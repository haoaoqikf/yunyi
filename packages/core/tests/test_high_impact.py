from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest

from yunyi_core.errors import UserError
from yunyi_core.high_impact import HighImpactActions


@pytest.fixture
def mail():
    return {
        "account": "work-mail",
        "to": ["reader@example.test"],
        "cc": [],
        "bcc": [],
        "subject": "试发",
        "body": "只保留模拟服务",
        "attachments": [{"id": "sample", "version": 2, "digest": "f" * 64, "name": "test.pdf"}],
    }


@pytest.fixture
def payment():
    return {
        "merchant": "模拟商店",
        "payment_method": "fake-card",
        "order": "fake-order",
        "amount_minor": 1999,
        "currency": "CNY",
    }


@pytest.fixture
def fake(store):
    sent = []
    charged = []
    dispatcher = HighImpactActions(store, {
        "mail.send": lambda payload, key: sent.append((payload, key)),
        "payment.submit": lambda payload, key: charged.append((payload, key)),
    })
    return dispatcher, sent, charged


def test_mail_prepare_has_no_effect_and_duplicate_confirmation_has_one_effect(fake, mail):
    dispatcher, sent, charged = fake
    action = dispatcher.prepare("request:55", "mail.send", mail)
    assert action["state"] == "prepared"
    assert not sent and not charged
    assert dispatcher.prepare("request:55", "mail.send", mail) == action
    result = dispatcher.confirm(action["id"], action["fingerprint"])
    assert result["state"] == "succeeded"
    assert dispatcher.confirm(action["id"], action["fingerprint"]) == result
    assert sent == [(mail, "request:55")]


def test_cancellation_prevents_payment_even_after_restart(store, fake, payment):
    dispatcher, _, charged = fake
    action = dispatcher.prepare("request:56", "payment.submit", payment)
    assert dispatcher.cancel(action["id"], action["fingerprint"])["state"] == "cancelled"
    rebuilt = HighImpactActions(store, dispatcher.handlers)
    assert rebuilt.confirm(action["id"], action["fingerprint"])["state"] == "cancelled"
    assert not charged


def test_price_change_invalidates_original_approval_even_if_changed_back(fake, payment):
    dispatcher, _, charged = fake
    started = dispatcher.prepare("charge-1", "payment.submit", payment)
    changed = dispatcher.prepare("charge-1", "payment.submit", {**payment, "amount_minor": 5000})
    restored = dispatcher.prepare("charge-1", "payment.submit", payment)
    for prior in (started, changed):
        with pytest.raises(UserError, match="确认内容已经变更"):
            dispatcher.confirm("charge-1", prior["fingerprint"])
    assert not charged
    dispatcher.confirm("charge-1", restored["fingerprint"])
    assert charged == [(payment, "charge-1")]


def test_changing_recipient_body_or_attachment_invalidates_approval(fake, mail):
    dispatcher, sent, _ = fake
    original = dispatcher.prepare("mail-1", "mail.send", mail)
    changed = {
        **mail, "to": ["other@example.test"], "body": "新内容",
        "attachments": [{**mail["attachments"][0], "version": 3, "digest": "e" * 64}],
    }
    updated = dispatcher.prepare("mail-1", "mail.send", changed)
    mail["to"].append("unrelated@example.test")
    updated["payload"]["attachments"].clear()
    with pytest.raises(UserError, match="确认内容已经变更"):
        dispatcher.confirm("mail-1", original["fingerprint"])
    result = dispatcher.confirm("mail-1", updated["fingerprint"])
    assert result["payload"] == changed
    assert sent == [(changed, "mail-1")]


def test_parallel_confirmations_across_service_instances_start_provider_once(store, payment):
    entered = Event()
    release = Event()
    records = []

    def provider(args, idempotency_key):
        records.append((args, idempotency_key))
        entered.set()
        assert release.wait(4)

    first = HighImpactActions(store, {"payment.submit": provider})
    second = HighImpactActions(store, {"payment.submit": provider})
    action = first.prepare("parallel", "payment.submit", payment)
    with ThreadPoolExecutor() as pool:
        job = pool.submit(first.confirm, "parallel", action["fingerprint"])
        try:
            assert entered.wait(4)
            assert second.confirm("parallel", action["fingerprint"])["state"] == "executing"
        finally:
            release.set()
        assert job.result(timeout=4)["state"] == "succeeded"
    assert records == [(payment, "parallel")]


def test_ambiguous_provider_error_cannot_trigger_resend(store, mail):
    calls = []

    def fake_provider(args, key):
        calls.append((args, key))
        raise TimeoutError("fake timeout after external side effect")

    dispatcher = HighImpactActions(store, {"mail.send": fake_provider})
    action = dispatcher.prepare("network", "mail.send", mail)
    assert dispatcher.confirm("network", action["fingerprint"])["state"] == "unverified"
    replaced = HighImpactActions(store, dispatcher.handlers)
    assert replaced.confirm("network", action["fingerprint"])["state"] == "unverified"
    assert len(calls) == 1


def test_restart_after_dispatch_crash_can_never_replay(store, mail):
    calls = []

    def fake_provider(_, key):
        calls.append(key)
        raise KeyboardInterrupt  # 模拟在发送之后、登记结果之前退出。

    dispatcher = HighImpactActions(store, {"mail.send": fake_provider})
    action = dispatcher.prepare("crash", "mail.send", mail)
    with pytest.raises(KeyboardInterrupt):
        dispatcher.confirm("crash", action["fingerprint"])
    assert HighImpactActions(store, dispatcher.handlers).confirm(
        "crash", action["fingerprint"],
    )["state"] == "executing"
    assert calls == ["crash"]


def test_unconfigured_connector_and_invalid_payload_are_rejected(store, fake, payment):
    dispatcher, _, charged = fake
    with pytest.raises(UserError, match="还未接入"):
        HighImpactActions(store).prepare("unavailable", "payment.submit", payment)
    with pytest.raises(UserError, match="支付确认内容"):
        dispatcher.prepare("unsupported", "payment.submit", {**payment, "note": "unexpected"})
    with pytest.raises(UserError, match="金额或币种"):
        dispatcher.prepare("invalid", "payment.submit", {**payment, "amount_minor": True})
    assert not charged
