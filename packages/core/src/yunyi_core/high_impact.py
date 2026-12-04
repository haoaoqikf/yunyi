"""独立于全局执行授权的高影响操作关口；本模块不接入任何真实服务。"""

import hashlib
import json
import re

from .errors import UserError


def _text(value, limit, *, empty=False):
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise UserError("确认内容缺失或超出长度限制。")
    return value


def _identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value):
        raise UserError("操作标识无效。")
    return value


def _addresses(values, *, required=False):
    if not isinstance(values, list) or len(values) > 100 or (required and not values):
        raise UserError("请填写有效的收件人列表。")
    for address in values:
        if not isinstance(address, str) or len(address) > 254 or not re.fullmatch(
            r"[^@\s,;<>]+@[^@\s,;<>]+", address
        ):
            raise UserError("收件人地址无效。")
    return list(values)


def _payload(kind, args):
    if not isinstance(args, dict):
        raise UserError("确认内容无效。")
    if kind == "mail.send":
        if set(args) != {"account", "to", "cc", "bcc", "subject", "body", "attachments"}:
            raise UserError("邮件确认内容不完整或包含未知字段。")
        attachments = args["attachments"]
        if not isinstance(attachments, list) or len(attachments) > 30:
            raise UserError("附件列表无效。")
        files = []
        for item in attachments:
            if not isinstance(item, dict) or set(item) != {"id", "version", "digest", "name"}:
                raise UserError("附件须引用已保存的确切资源版本。")
            version = item["version"]
            digest = item["digest"]
            if type(version) is not int or not 0 < version < 2**63 or not (
                isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest)
            ):
                raise UserError("附件版本无效。")
            files.append({
                "id": _identifier(item["id"]), "version": version, "digest": digest,
                "name": _text(item["name"], 240),
            })
        subject = _text(args["subject"], 500, empty=True)
        if "\r" in subject or "\n" in subject:
            raise UserError("邮件标题不能换行。")
        return {
            "account": _identifier(args["account"]),
            "to": _addresses(args["to"], required=True),
            "cc": _addresses(args["cc"]),
            "bcc": _addresses(args["bcc"]),
            "subject": subject,
            "body": _text(args["body"], 100_000, empty=True),
            "attachments": files,
        }
    if kind == "payment.submit":
        if set(args) != {"merchant", "payment_method", "order", "amount_minor", "currency"}:
            raise UserError("支付确认内容不完整或包含未知字段。")
        amount = args["amount_minor"]
        currency = args["currency"]
        if type(amount) is not int or not 0 < amount < 2**53 or not (
            isinstance(currency, str) and re.fullmatch(r"[A-Z]{3}", currency)
        ):
            raise UserError("支付金额或币种无效。")
        return {
            "merchant": _text(args["merchant"], 240),
            "payment_method": _identifier(args["payment_method"]),
            "order": _identifier(args["order"]),
            "amount_minor": amount,
            "currency": currency,
        }
    raise UserError("未知的高影响操作。")


def _json(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _snapshot(row):
    if row is None:
        raise UserError("找不到这项确认。")
    return {"id": row["id"], "kind": row["kind"], "payload": json.loads(row["payload"]),
            "fingerprint": row["fingerprint"], "state": row["state"]}


class HighImpactActions:
    """服务端服务：只有经过可信用户确认的入口可调用 confirm；模型只可准备。

    handlers 接收 (已固化的 payload, operation_id)。适配器必须按原参数执行，并以
    operation_id 作为远端幂等键（若支持）。异常或中断后不自动重试。
    """

    def __init__(self, store, handlers=None):
        self.store = store
        self.handlers = dict(handlers or {})

    @staticmethod
    def _read(db, id):
        return _snapshot(db.execute(
            "SELECT * FROM high_impact_action WHERE id=?", (id,),
        ).fetchone())

    def get(self, operation_id):
        with self.store.connect() as db:
            return self._read(db, _identifier(operation_id))

    def prepare(self, operation_id, kind, payload):
        id = _identifier(operation_id)
        args = _payload(kind, payload)
        if kind not in self.handlers:
            raise UserError("此操作还未接入可执行服务。")
        encoded = _json(args)
        # 每次内容更新都有独立批准标识，即使后来改回旧值也不复用旧卡。
        from uuid import uuid4

        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT * FROM high_impact_action WHERE id=?", (id,),
            ).fetchone()
            if row is not None:
                if row["kind"] != kind:
                    raise UserError("不能变更已登记的操作类型。")
                if row["payload"] == encoded:
                    return _snapshot(row)
                if row["state"] != "prepared":
                    raise UserError("这项确认已结束，请重新准备新的操作。")
            fingerprint = hashlib.sha256(
                _json([id, kind, args, uuid4().hex]).encode("utf-8")
            ).hexdigest()
            db.execute(
                """INSERT INTO high_impact_action(id,kind,payload,fingerprint,state)
                   VALUES (?,?,?,?,'prepared')
                   ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,
                     fingerprint=excluded.fingerprint, updated=CURRENT_TIMESTAMP""",
                (id, kind, encoded, fingerprint),
            )
            return self._read(db, id)

    def cancel(self, operation_id, fingerprint):
        return self._claim(_identifier(operation_id), fingerprint, "cancelled")[0]

    def _claim(self, id, fingerprint, next_state):
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            action = self._read(db, id)
            if fingerprint != action["fingerprint"]:
                raise UserError("确认内容已经变更，请查看更新后的内容。")
            if action["state"] != "prepared":
                return action, False
            if next_state == "executing" and action["kind"] not in self.handlers:
                raise UserError("此操作还未接入可执行服务。")
            db.execute(
                "UPDATE high_impact_action SET state=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                (next_state, id),
            )
            return self._read(db, id), True

    def confirm(self, operation_id, fingerprint):
        id = _identifier(operation_id)
        action, claimed = self._claim(id, fingerprint, "executing")
        if not claimed:
            return action

        try:
            self.handlers[action["kind"]](action["payload"], id)
        except Exception:
            # 发送后丢失回执也可能抛出异常，不能以此推断没有副作用。
            state = "unverified"
        else:
            state = "succeeded"
        with self.store.connect() as db:
            db.execute(
                "UPDATE high_impact_action SET state=?,updated=CURRENT_TIMESTAMP WHERE id=?",
                (state, id),
            )
            return self._read(db, id)
