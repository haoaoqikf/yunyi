from yunyi_core.role_web import BrowserSessions, SESSION_TTL, TICKET_TTL, WEB_METHODS


def test_one_time_web_ticket_and_expiration(tmp_path, monkeypatch):
    (tmp_path / "index.html").touch()
    (tmp_path / "assets").mkdir()
    now = [100.0]
    monkeypatch.setattr("yunyi_core.role_web.time.monotonic", lambda: now[0])
    local = BrowserSessions({"port": 12345}, tmp_path)
    code = local.ticket().split("#ticket=")[1]
    assert local.exchange("incorrect") is None
    session = local.exchange(code)
    assert session and local.valid(session)
    assert local.exchange(code) is None
    # Neither bootstrap code nor session bearer is stored in cleartext.
    assert session not in local.sessions
    later = local.ticket().split("#ticket=")[1]
    now[0] += TICKET_TTL + 1
    assert local.exchange(later) is None
    assert local.valid(session)
    now[0] += SESSION_TTL
    assert not local.valid(session)
    fresh = local.exchange(local.ticket().split("#ticket=")[1])
    local.sign_out(fresh)
    assert not local.valid(fresh)
    assert "web.open_local" not in WEB_METHODS
    assert "browser.open" not in WEB_METHODS


def test_browser_role_secret_is_not_a_browser_session(tmp_path):
    (tmp_path / "index.html").touch()
    (tmp_path / "assets").mkdir()
    local = BrowserSessions({"port":12345, "client_token":"n"*32, "worker_token":"w"*32}, tmp_path)
    assert not local.valid("n"*32)
    assert not local.valid("w"*32)
    assert local.exchange("n"*32) is None
    assert local.exchange("w"*32) is None
