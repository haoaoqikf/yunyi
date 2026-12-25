import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from time import monotonic, sleep
from uuid import uuid4

import httpx
import pytest
from websockets.sync.client import connect

from fixtures.fake_provider import FakeProvider
from yunyi_core.local_roles import auth, endpoint, ready_server
from yunyi_core.role_broker import WorkerBroker
from yunyi_core.storage import Store


def await_value(fn, seconds=25):
    until=monotonic()+seconds
    while monotonic()<until:
        result=fn()
        if result:
            return result
        sleep(.1)
    raise AssertionError("等待角色状态超时")


def test_broker_never_reassigns_unknown_job(tmp_path):
    broker=WorkerBroker(Store(tmp_path))
    session="a"*32
    broker.register(session,"windows",["workspace"])
    job=broker.enqueue("workspace.write_bytes",{"test":"not executed"})
    claimed=broker.poll(session,1)["jobs"]
    assert [row["id"] for row in claimed]==[job.id]
    assert not broker.poll(session,1)["jobs"]
    broker.unregister(session)
    assert job.state=="unknown"
    broker.register("b"*32,"windows",["workspace"])
    assert not broker.poll("b"*32,8)["jobs"]
    assert not broker.finish("b"*32,job.id,{"ok":True})["accepted"]
    second=broker.enqueue("workspace.read_bytes",{})
    broker.cancel(second)
    assert not broker.poll("b"*32,8)["jobs"]
    assert second.state=="cancelled"
    with broker.store.connect() as db:
        assert db.execute("SELECT state FROM role_job WHERE id=?",(job.id,)).fetchone()[0]=="unknown"


def test_three_real_processes_share_state_and_dispatch(tmp_path):
    work=tmp_path/"work";work.mkdir();data=tmp_path/"data";data.mkdir()
    (work/"fixture.txt").write_text("角色验收标识：蓝鲸271",encoding="utf-8")
    live=os.environ.get("YUNYI_ROLE_LIVE")=="1"
    steps=[
        {"kind":"tool","name":"read_file","args":{"path":"fixture.txt"}},
        {"kind":"text","text":"读到蓝鲸271。"},
        {"kind":"tool","name":"write_file","args":{"path":"result.txt","content":"角色写入已核验"}},
        {"kind":"text","text":"已写入角色验收文件。"},
        {"kind":"tool","name":"shell" if os.name=="nt" else "run_command",
         "args":({"command":"Write-Output 'worker-terminal-271'"} if os.name=="nt" else {"command":"printf worker-terminal-271"})},
        {"kind":"text","text":"终端输出 worker-terminal-271。"},
    ]
    provider=FakeProvider("openai",steps)
    with provider:
        env={**os.environ,"ROLE_TEST_PROVIDER":provider.base_url}
        if live:
            env.update(ROLE_TEST_PROVIDER="https://opencode.ai/inference/go/openai/v1",
                       ROLE_TEST_KEY=os.environ["OPENCODE_GO_API_KEY"],ROLE_TEST_MODEL="deepseek-v4.1-flash")
        launcher=Path(__file__).parent/"fixtures/role_process.py"
        processes=[]
        def spawn(role,pipe=False):
            role_env=dict(env)
            if role!="server":
                role_env.pop("ROLE_TEST_KEY",None)
            role_env.pop("OPENCODE_GO_API_KEY",None)
            process=subprocess.Popen([sys.executable,str(launcher),role,str(data),str(work)],env=role_env,
                stdin=subprocess.PIPE if pipe else subprocess.DEVNULL,
                stdout=subprocess.PIPE if pipe else subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,text=pipe,encoding="utf-8" if pipe else None)
            processes.append(process)
            return process
        def get_descriptor():
            return ready_server(data/"runtime")
        def packet(method, params=None, id=None):
            return {"version":1,"kind":"request","id":id or str(uuid4()),"method":method,"params":params or {}}
        with httpx.Client(trust_env=False,timeout=120) as http:
            try:
                server=spawn("server");desc=await_value(get_descriptor,45);url=endpoint(desc)
                def post(p,descriptor=None):
                    d=descriptor or desc
                    result=http.post(endpoint(d)+"/v1/rpc",headers=auth(d,"client"),json=p)
                    assert result.status_code==200,result.text
                    return result.json()
                def status():
                    return post(packet("status"))["result"]["roles"]["worker"]
                assert not status()["online"]
                assert http.post(url+"/v1/rpc",json=packet("timeline")).status_code==401
                assert http.post(url+"/v1/rpc",headers=auth(desc,"worker"),json=packet("timeline")).status_code==401
                assert http.post(url+"/v1/worker/poll",headers=auth(desc,"client"),json={}).status_code==401
                worker=spawn("worker");await_value(lambda:status()["online"],45)
                adapter=spawn("client",pipe=True)
                request=packet("status")
                adapter.stdin.write(json.dumps(request)+"\n");adapter.stdin.flush()
                for line in adapter.stdout:
                    msg=json.loads(line)
                    if msg.get("id")==request["id"]:
                        assert msg["result"]["roles"]["worker"]["online"]
                        break
                else:
                    pytest.fail("桌面适配器未收到服务端回执")
                # Client process can leave without stopping the other roles.
                adapter.stdin.close()
                adapter.wait(timeout=10)
                assert server.poll() is None and worker.poll() is None and status()["online"]

                with connect(url.replace("http://","ws://")+"/v1/events?after=-1",
                             additional_headers=auth(desc,"client"),proxy=None,open_timeout=5) as ws:
                    assert json.loads(ws.recv(timeout=5))["event"]["name"]=="timeline"
                    question="请读取测试目录中的 fixture.txt，仅根据文件内容回答其中的标识，不联网，不修改文件。"
                    query=packet("chat.send",{"text":question})
                    result=post(query)
                    assert "error" not in result,result
                    duplicate=post(query)
                    assert result==duplicate
                    different={**query,"params":{"text":"另外的问题"}}
                    assert "error" in post(different)
                    snapshot=post(packet("timeline"))["result"]
                    user=[m for m in snapshot["messages"] if m["role"]=="用户" and m["body"]==question]
                    assert len(user)==1
                    reply=[m for m in snapshot["messages"] if m["reply_to"]==user[0]["id"]]
                    assert any("蓝鲸271" in m["body"] for m in reply),reply
                    seen=set()
                    deadline=monotonic()+8
                    while monotonic()<deadline:
                        event=json.loads(ws.recv(timeout=4))["event"]
                        seen.add(event["name"])
                        if "timeline" in seen and "chat.stream" in seen:
                            break
                    assert "timeline" in seen
                with sqlite3.connect(data/"yunyi.sqlite3") as db:
                    assert db.execute("SELECT count(*) FROM role_job WHERE operation='workspace.read_bytes' AND state='completed'").fetchone()[0]>0
                    assert not db.execute("SELECT 1 FROM role_job WHERE operation='workspace.write_bytes'").fetchone()

                # Pause the actual worker. Server keeps serving and queues the
                # local work until a newly registered worker is available.
                assert http.post(url+"/v1/control/worker",headers=auth(desc,"client")).status_code==200
                worker.wait(timeout=15)
                await_value(lambda:not status()["online"])
                assert post(packet("timeline"))["result"]["messages"]
                write_question="请在测试项目目录中新建 result.txt 并写入“角色写入已核验”，不要联网。"
                queued=packet("chat.send",{"text":write_question})
                with ThreadPoolExecutor(max_workers=1) as pool:
                    future=pool.submit(post,queued)
                    await_value(lambda: status()["waiting"]>0,60)
                    assert not (work/"result.txt").exists()
                    worker=spawn("worker")
                    done=future.result(timeout=120)
                    assert "error" not in done,done
                assert (work/"result.txt").read_text(encoding="utf-8")=="角色写入已核验"
                assert post(queued)==done
                with sqlite3.connect(data/"yunyi.sqlite3") as db:
                    assert db.execute("SELECT count(*) FROM role_job WHERE operation='workspace.write_bytes' AND state='completed'").fetchone()[0]==1

                # Explicit shell execution traverses the real SDK workspace
                # adapter; the provider stub supplies only the tool arguments.
                terminal_text = ("请实际使用本机 PowerShell 执行 Write-Output 'worker-terminal-271' 并报告结果，不联网。"
                                 if os.name=="nt" else "请实际调用本机终端执行 printf worker-terminal-271 并报告真实结果，不联网。")
                if not live:
                    result=post(packet("chat.send",{"text":terminal_text}))
                    assert "error" not in result,result
                    with sqlite3.connect(data/"yunyi.sqlite3") as db:
                        assert db.execute("SELECT count(*) FROM role_job WHERE operation='workspace.run' AND state='completed'").fetchone()[0]>0
                smoke=post(packet("fixture.process_smoke"))
                assert smoke["result"]=={"output":"worker-process-verified","exit":0},smoke
                acp_dir=work/"acp";acp_dir.mkdir()
                task=post(packet("task.prepare",{"goal":"写入","directory":str(acp_dir),"executor":"claude"}))["result"]["id"]
                confirmed=post(packet("task.confirm",{"id":task,"directory":str(acp_dir),"executor":"claude"}))
                assert "error" not in confirmed,confirmed
                def awaiting_permission():
                    records=post(packet("timeline"))["result"]["messages"]
                    return next((m["detail"]["permission"] for m in records
                                 if m["detail"].get("task")==task and m["detail"].get("permission")),None)
                permission=await_value(awaiting_permission,30)
                assert not (acp_dir/"result.txt").exists()
                allow=post(packet("task.permission",{"id":task,"permission":permission,"allow":True}))
                assert "error" not in allow,allow
                def acp_done():
                    return next((t for t in post(packet("timeline"))["result"]["tasks"]
                                 if t["id"]==task and t["state"]=="完成"),None)
                await_value(acp_done,30)
                assert (acp_dir/"result.txt").read_text(encoding="utf-8")=="已授权"
                with sqlite3.connect(data/"yunyi.sqlite3") as db:
                    assert db.execute("SELECT count(*) FROM role_job WHERE operation='acp_process.start' AND state='completed'").fetchone()[0]>=1
                    assert db.execute("SELECT count(*) FROM role_job WHERE operation='background_process.start' AND state='completed'").fetchone()[0]>=1

                # Explicit server stop and restart do not duplicate already
                # committed requests, even if a UI tries the same packet.
                http.post(url+"/v1/control/server",headers=auth(desc,"client")).raise_for_status()
                server.wait(timeout=20)
                server=spawn("server")
                desc=await_value(lambda:(d if (d:=get_descriptor()) and d["epoch"]!=desc["epoch"] else None),45)
                url=endpoint(desc)
                assert post(queued)==done
                snap=post(packet("timeline"))["result"]
                assert len([m for m in snap["messages"] if m["role"]=="用户" and m["body"]==write_question])==1
                print("PASS roles: authenticates, registered worker, desktop proxy leaves, read, multi-client event, offline wait, write once, restart dedup")
            finally:
                for process in reversed(processes):
                    if process.poll() is None:
                        process.terminate()
                for process in processes:
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill();process.wait()


def test_background_uncertain_node_launch_is_not_repeated(tmp_path, vault, monkeypatch):
    from datetime import timedelta
    from threading import Event
    from types import SimpleNamespace
    from yunyi_core import background, remote_execution
    from yunyi_core.execution_trust import CAPABILITIES, ExecutionTrust
    from yunyi_core.errors import UserError

    store=Store(tmp_path)
    trust=ExecutionTrust(store)
    trust.grant(0,{k:v[0] for k,v in CAPABILITIES.items()})
    tasks=background.BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    tasks.worker_broker=SimpleNamespace(status=lambda:{"online":True})
    monkeypatch.setattr(background,"check_script",lambda _:None)
    monkeypatch.setattr(background.shutil,"which",lambda _:sys.executable)
    calls=[]
    def uncertain(*args,**kwargs):
        calls.append(1)
        raise UserError("执行节点响应丢失，状态待核实")
    monkeypatch.setattr(remote_execution,"RemoteProcess",uncertain)
    folder=tasks.directory("once");folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("Write-Output '{}'",encoding="utf8")
    stamp=background.now()
    tasks.save("once","测试","v1.ps1",{"kind":"once","at":(stamp+timedelta(seconds=60)).isoformat()})
    with store.connect() as db:
        db.execute("UPDATE background_task SET due=? WHERE id='once'",(stamp.isoformat(),))
    tasks.tick()
    tasks.tick()
    assert calls==[1]
    assert tasks.get("once")["due"] is None
    run=tasks.get("once")["runs"][0]
    assert "待核实" in run["diagnostic"] and run["state"]=="失败"
    tasks.close()
