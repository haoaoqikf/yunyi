"""Actual TLS/WS Server + independent clients; isolated synthetic database."""
import hashlib
import json
import os
from pathlib import Path
import socket
import ssl
import sqlite3
import subprocess
import sys
from time import sleep
from uuid import uuid4

import httpx
import pytest
from websockets.sync.client import connect
from fixtures.fake_provider import FakeProvider
from test_local_roles import await_value
from yunyi_core.local_roles import auth, endpoint, ready_server
from yunyi_core.role_mobile import interfaces, private_address


def test_private_addresses():
    assert private_address("192.168.1.1")
    assert private_address("172.16.0.1")
    assert private_address("10.0.0.2")
    for host in ("127.0.0.1", "0.0.0.0", "8.8.8.8", "172.32.0.1", "::1", "localhost"):
        assert not private_address(host)


def test_mobile_lan_pair_sync_revoke(tmp_path):
    addresses=interfaces()
    loopback=not addresses
    host=next(iter(addresses),"127.0.0.1")
    with socket.socket() as sock:
        sock.bind((host,0));port=sock.getsockname()[1]
    data=tmp_path/"data";data.mkdir();work=tmp_path/"work";work.mkdir()
    (work/"fixture.txt").write_text("移动验收蓝鲸271",encoding="utf-8")
    live=os.getenv("YUNYI_MOBILE_LIVE")=="1"
    with FakeProvider("openai",[
        {"kind":"tool","name":"read_file","args":{"path":"fixture.txt"}},
        {"kind":"text","text":"移动验收蓝鲸271。"},
    ]) as provider:
        env={**os.environ,"ROLE_TEST_PROVIDER":provider.base_url}
        if loopback: env["ROLE_TEST_MOBILE_LOOPBACK"]="1"
        if live:
            env.update(ROLE_TEST_PROVIDER="https://opencode.ai/inference/go/openai/v1",
                       ROLE_TEST_KEY=env.pop("OPENCODE_GO_API_KEY"),ROLE_TEST_MODEL="deepseek-v4.1-flash")
        launcher=Path(__file__).parent/"fixtures/role_process.py"
        processes=[]
        def spawn(role):
            e=dict(env)
            if role!="server":e.pop("ROLE_TEST_KEY",None)
            p=subprocess.Popen([sys.executable,str(launcher),role,str(data),str(work)],env=e,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            processes.append(p);return p
        def packet(method,params=None):
            return {"version":1,"kind":"request","id":str(uuid4()),"method":method,"params":params or {}}
        with httpx.Client(trust_env=False,timeout=120) as local:
            try:
                server=spawn("server");desc=await_value(lambda:ready_server(data/"runtime"),45);url=endpoint(desc)
                def native(method,params=None):
                    r=local.post(url+"/v1/rpc",headers=auth(desc,"client"),json=packet(method,params))
                    assert r.status_code==200,r.text
                    return r.json()["result"]
                assert not native("mobile.status")["enabled"]
                assert native("mobile.enable",{"host":host,"port":port})["enabled"]
                grant=native("mobile.pair");code=json.loads(grant["pairing"])
                assert grant["qr"].startswith("data:image/svg+xml;base64,")
                cert=data/"runtime"/"mobile-cert.pem"
                assert hashlib.sha256(ssl.PEM_cert_to_DER_cert(cert.read_text())).hexdigest()==code["pin"]
                ctx=ssl.create_default_context(cafile=str(cert))
                address=f"https://{host}:{port}"
                with httpx.Client(trust_env=False,timeout=10) as untrusted:
                    with pytest.raises(httpx.ConnectError):
                        untrusted.get(address+"/mobile/status")
                with httpx.Client(verify=ctx,trust_env=False,timeout=120) as mobile:
                    def pair(ticket):
                        return mobile.post(address+"/mobile/pair",json={"ticket":ticket,"name":"验收手机"})
                    assert pair("A"*43).status_code==401
                    assert mobile.get(address+"/mobile/status").status_code==401
                    credentials=pair(code["ticket"]);assert credentials.status_code==200,credentials.text
                    assert pair(code["ticket"]).status_code==401
                    device=credentials.json();headers={"Authorization":"Bearer "+device["token"]}
                    assert mobile.get(address+"/mobile/status",headers={**headers,"Origin":"https://bad.example"}).status_code==403
                    assert mobile.post(address+"/v1/rpc",headers=headers,json=packet("status")).status_code==404
                    assert mobile.post(address+"/mobile/rpc",headers=headers,json=packet("mobile.status")).status_code==403
                    def rpc(p):
                        r=mobile.post(address+"/mobile/rpc",headers=headers,json=p)
                        assert r.status_code==200,r.text
                        return r.json()
                    assert rpc(packet("timeline"))["result"]["messages"]==native("timeline")["messages"]
                    spawn("worker");await_value(lambda:native("status")["roles"]["worker"]["online"],45)
                    with connect(address.replace("https:","wss:")+"/mobile/events?after=-1",ssl=ctx,
                                 additional_headers=headers,proxy=None,open_timeout=6) as ws:
                        assert json.loads(ws.recv(timeout=8))["event"]["name"]=="timeline"
                        q=packet("chat.send",{"text":"请读取测试目录 fixture.txt，只回答内容，不联网，不修改文件。","viewport":{"width":390,"height":680,"device":"mobile"}})
                        first=rpc(q);assert "error" not in first,first
                        assert rpc(q)==first
                        snapshot=native("timeline")
                        users=[m for m in snapshot["messages"] if m["body"]==q["params"]["text"]]
                        assert len(users)==1
                        assert any("移动验收蓝鲸271" in m["body"] for m in snapshot["messages"] if m["reply_to"]==users[0]["id"])
                        assert rpc(packet("timeline"))["result"]["messages"]==snapshot["messages"]
                        assert json.loads(ws.recv(timeout=8))["event"]
                    with sqlite3.connect(data/"yunyi.sqlite3") as db:
                        assert db.execute("SELECT token_digest FROM mobile_device WHERE id=?",(device["device_id"],)).fetchone()[0]==hashlib.sha256(device["token"].encode()).hexdigest()
                        assert not db.execute("SELECT 1 FROM role_request WHERE response LIKE ?",("%"+code["ticket"]+"%",)).fetchone()
                    old_epoch=desc["epoch"]
                    server.terminate();server.wait(timeout=15)
                    server=spawn("server")
                    desc=await_value(lambda:(d if (d:=ready_server(data/"runtime")) and d["epoch"]!=old_epoch else None),45)
                    url=endpoint(desc)
                    assert native("mobile.status")["enabled"]
                    assert mobile.get(address+"/mobile/status",headers=headers).json()["epoch"]==desc["epoch"]
                    assert rpc(q)==first
                    assert rpc(packet("timeline"))["result"]["messages"]==snapshot["messages"]
                    native("mobile.revoke",{"id":device["device_id"]})
                    assert mobile.get(address+"/mobile/status",headers=headers).status_code==401
                assert not native("mobile.disable")["enabled"]
            finally:
                for p in reversed(processes):
                    if p.poll() is None:p.terminate()
                for p in processes:
                    try:p.wait(timeout=10)
                    except subprocess.TimeoutExpired:p.kill();p.wait()
