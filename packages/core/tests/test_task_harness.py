import json
import os
import sqlite3
import subprocess
import sys
from datetime import timedelta
from pathlib import Path
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import httpx
import pytest

from fixtures.fake_provider import FakeProvider
from yunyi_core import background, task_contract, task_repair
from yunyi_core.background import BackgroundTasks, now
from yunyi_core.execution_trust import ExecutionTrust
from yunyi_core.local_roles import auth, endpoint, ready_server
from yunyi_core.storage import Store


REPORT = {"kind":"event","version":1,"type":"report","id":"sample-day","source":"fixture-weather",
          "subject":"weather","time":"2026-12-25T00:00:00Z","facts":{"temperature":12,"summary":"晴"}}


def wait(fn, seconds=30):
    until = monotonic()+seconds
    while monotonic()<until:
        value = fn()
        if value:
            return value
        sleep(.1)
    raise AssertionError("等待任务状态超时")


def test_contract_sample_and_report_wrapper():
    with pytest.raises(task_contract.ContractError, match="成功样例"):
        task_contract.preflight("report", None, "conversation")
    with pytest.raises(task_contract.ContractError, match="report"):
        task_contract.preflight("report", REPORT, "conversation")
    sample={"kind":"report","text":"天气晴","source":"weather"}
    task_contract.preflight("report", sample, "conversation")
    a=task_contract.normalize_result(sample,"report","conversation","slot-a")
    b=task_contract.normalize_result(sample,"report","conversation","slot-b")
    assert a["kind"]=="conversation" and a["key"]!=b["key"]
    assert task_contract.normalize_result(sample,"report","silent","slot-a")=={"kind":"silent"}
    with pytest.raises(task_contract.ContractError, match="key"):
        task_contract.validate_result({"kind":"conversation","text":"x","source":"y"})
    assert task_contract.adapter_eligible(REPORT,"legacy","conversation")
    assert not task_contract.adapter_eligible({**REPORT,"facts":{"nested":{}}},"legacy","conversation")
    assert not task_contract.adapter_eligible(REPORT,"observation","conversation")
    assert task_repair.decide('{"action":"report_event_v1","code":"evil"}',True,"conversation")=="review"
    assert task_repair.decide('{"action":"report_event_v1"}',False,"conversation")=="review"
    assert task_contract.adapter_eligible(sample,"legacy","conversation","unknown_kind")
    event={k:v for k,v in REPORT.items() if k!="version"}
    event["type"]="alert"
    assert task_contract.adapter_eligible(event,"observation","conversation","event_fields")
    assert not task_contract.adapter_eligible({**event,"version":2},"observation","conversation","event_fields")
    assert task_repair.decide('{"action":"event_version_v1"}',True,"conversation","event_fields")=="event_version_v1"
    assert task_contract.contains_secret({"facts":["secret-key"]},"secret-key")


def test_bad_contract_preflight_leaves_no_task(tmp_path,vault,monkeypatch):
    store=Store(tmp_path)
    trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    monkeypatch.setattr(background,"check_script",lambda _:None)
    with pytest.raises(background.BackgroundSetupError,match="结果契约校验失败"):
        tasks.configure(1,"模拟日报","not executed",{"kind":"interval","seconds":60},30,"conversation",
                        result_contract="report",sample_result=REPORT)
    assert not tasks.directory("task-1").exists()
    assert tasks.get()["items"]==[]
    tasks.close()


def test_repair_cancelled_on_user_edit(tmp_path,vault,monkeypatch):
    store=Store(tmp_path)
    trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    started,release=Event(),Event()
    def fake_model(prompt):
        assert "fixture-weather" not in prompt and "temperature" not in prompt
        started.set()
        assert release.wait(5)
        return '{"action":"report_event_v1"}'
    tasks.repair_answer=fake_model
    monkeypatch.setattr(background,"check_script",lambda _:None)
    folder=tasks.directory("test");folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("synthetic",encoding="utf-8")
    task=tasks.save("test","测试天气日报","v1.ps1",{"kind":"interval","seconds":60})
    with store.connect() as db:
        db.execute("INSERT INTO background_run(id,task,state,scheduled) VALUES ('r','test','运行中',?)",(now().isoformat(),))
    tasks._settle(task,"r","失败",None,trust.snapshot()["revision"],diagnostic="协议错误",
        stage="validate",error_code="event_report",repair_eligible=True)
    tasks._repair_tick()
    assert started.wait(5)
    tasks.action("test","pause",task["revision"])
    release.set()
    tasks.repair_thread.join(5)
    latest=tasks.get("test")
    assert latest["state"]=="暂停" and latest["output_adapter"] is None
    assert latest["repairs"][0]["state"]=="已取消"
    tasks.close()


def test_real_roles_repair_report_next_scheduled_slot(tmp_path):
    """Actual Server/Worker processes and real scheduler, JSON probe on Linux.
    Windows uses genuine PowerShell; Linux runner is a fixed fixture, not PS.
    Optional real DeepSeek receives only the diagnostic classification.
    """
    data=tmp_path/"data";data.mkdir();work=tmp_path/"work";work.mkdir()
    folder=data/"tasks"/"weather";folder.mkdir(parents=True)
    script=folder/"report.ps1"
    if os.name=="nt":
        # Actual PowerShell emits the exact invalid-report event.
        literal=json.dumps(REPORT,ensure_ascii=False).replace("'","''")
        script.write_text("[Console]::OutputEncoding=[Text.Encoding]::UTF8\n'"+literal+"'\n",encoding="utf-8-sig")
    else:
        # The role Worker starts a real executable, whose output is isolated
        # deterministic JSON. Never claim native PS testing on POSIX.
        bindir=tmp_path/"bin";bindir.mkdir()
        ps=bindir/"pwsh"
        ps.write_text("#!"+sys.executable+"\nimport sys,pathlib\nif '-File' in sys.argv: sys.stdout.buffer.write(pathlib.Path(sys.argv[-1]).read_bytes())\n",encoding="utf-8")
        ps.chmod(0o700)
        script.write_text(json.dumps(REPORT,ensure_ascii=False),encoding="utf-8")
    live=os.environ.get("YUNYI_TASK_LIVE")=="1"
    provider=FakeProvider("openai",[{"kind":"text","text":'{"action":"report_event_v1"}'}])
    with provider:
        env={**os.environ,"ROLE_TEST_PROVIDER":provider.base_url}
        if os.name!="nt":
            env["PATH"]=str(bindir)+os.pathsep+env["PATH"]
        if live:
            env.update(ROLE_TEST_PROVIDER="https://opencode.ai/inference/go/openai/v1",
                       ROLE_TEST_KEY=os.environ["OPENCODE_GO_API_KEY"],ROLE_TEST_MODEL="deepseek-v4.1-flash")
        else:
            for k in ("HTTP_PROXY","http_proxy","HTTPS_PROXY","https_proxy","ALL_PROXY","all_proxy"):
                env.pop(k,None)
        env.pop("OPENCODE_GO_API_KEY",None)
        launcher=Path(__file__).parent/"fixtures/role_process.py"
        processes=[]
        def spawn(role):
            node_env=dict(env)
            if role!="server":
                node_env.pop("ROLE_TEST_KEY",None)
            process=subprocess.Popen([sys.executable,str(launcher),role,str(data),str(work)],
                stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=node_env)
            processes.append(process)
        with httpx.Client(trust_env=False,timeout=120) as http:
            try:
                spawn("server")
                desc=wait(lambda:ready_server(data/"runtime"),45);url=endpoint(desc)
                def rpc(method,params=None):
                    result=http.post(url+"/v1/rpc",headers=auth(desc,"client"),json={
                        "version":1,"kind":"request","id":str(uuid4()),"method":method,"params":params or {}}).json()
                    assert "error" not in result,result
                    return result["result"]
                spawn("worker")
                wait(lambda:rpc("status")["roles"]["worker"]["online"],45)
                task=rpc("background.save",{"id":"weather","name":"隔离天气日报","script":"report.ps1",
                    "schedule":{"kind":"daily","time":"08:00","zone":"Asia/Shanghai"},"delivery":"conversation"})
                # Set a deterministic due time for an interval instead of
                # depending on the wall-clock daily grace window.
                task=rpc("background.save",{"id":"weather","name":"隔离天气日报","script":"report.ps1",
                    "schedule":{"kind":"interval","seconds":60},"delivery":"conversation","revision":task["revision"]})
                initial_revision=task["revision"]
                def due():
                    with sqlite3.connect(data/"yunyi.sqlite3") as db:
                        db.execute("UPDATE background_task SET due=? WHERE id='weather'",((now()-timedelta(seconds=1)).isoformat(),))
                due()
                def repaired():
                    task=rpc("background.get",{"id":"weather"})
                    return task if (task.get("repair") or {}).get("state")=="已修复" else None
                fixed=wait(repaired,90)
                assert fixed["revision"]==initial_revision+1 and fixed["script"]=="report.ps1"
                assert fixed["output_adapter"]=="report_event_v1"
                assert len(fixed["runs"])==1 and fixed["runs"][0]["state"]=="失败"
                assert fixed["runs"][0]["error_code"]=="event_report"
                assert fixed["runs"][0]["stage"]=="validate"
                assert rpc("background.get")["items"][0]["last_run"]["diagnostic"]
                assert fixed["schedule"]=={"kind":"interval","seconds":60}
                assert fixed["due"] is not None
                assert not rpc("timeline")["messages"],"failed historical slot must not be replayed"
                assert "report_event_v1" in fixed["repairs"][0]["adapter"]
                due()
                def delivered():
                    task=rpc("background.get",{"id":"weather"})
                    return task if len(task["runs"])==2 and task["runs"][0]["state"]=="完成" else None
                done=wait(delivered,30)
                assert done["runs"][0]["delivery_state"]=="delivered"
                assert len(done["repairs"])==1
                messages=rpc("timeline")["messages"]
                assert len(messages)==1 and "12" in messages[0]["body"]
                with sqlite3.connect(data/"yunyi.sqlite3") as db:
                    assert db.execute("SELECT COUNT(*) FROM role_job WHERE operation='background_process.start' AND state='completed'").fetchone()[0]==2
                if not live:
                    # Classifier receives no raw output, script path or task name.
                    assert len(provider.requests)>=1
                    payload=json.dumps(provider.requests[0]["body"],ensure_ascii=False)
                    assert "event_report" in payload and "fixture-weather" not in payload and "晴" not in payload
                print("PASS real Server/Worker scheduled fault -> bounded model repair -> next slot delivery", "DeepSeek" if live else "fixture")
            finally:
                for p in reversed(processes):
                    if p.poll() is None:p.terminate()
                for p in processes:
                    try:p.wait(timeout=5)
                    except subprocess.TimeoutExpired:p.kill();p.wait()


@pytest.mark.parametrize("corrected",[True,False])
def test_model_registration_requires_contract_and_never_claims_missing_task(tmp_path,vault,monkeypatch,corrected):
    from yunyi_core.service import Service
    monkeypatch.setattr(background,"check_script",lambda _:None)
    code="@{ kind='report'; text='测试'; source='fixture' } | ConvertTo-Json -Compress"
    args={"name":"模拟日报","schedule":{"kind":"daily","time":"08:00","zone":"Asia/Shanghai"},
          "delivery":"conversation","code":code,"result_contract":"report"}
    steps=[{"kind":"tool","name":"configure_background_task","args":{**args,"sample_result":REPORT}}]
    if corrected:
        steps.append({"kind":"tool","name":"configure_background_task","args":{**args,"sample_result":{"kind":"report","text":"测试","source":"fixture"}}})
    steps.append({"kind":"text","text":"已登记。"})
    with FakeProvider("openai",steps) as provider:
        app=Service(tmp_path,lambda *_:None,vault,discovery_feeds=(),discovery_explore=False,defer_polling=True)
        try:
            app.trust.grant(0,{item["id"]:item["version"] for item in app.trust.snapshot()["capabilities"]})
            app.handlers["provider.save"](config={"name":"fixture","api":"openai","base_url":provider.base_url,
                "models":[{"id":"fake"}]},key="fixture-key",active_model="fake")
            try:
                result=app.handlers["chat.send"](text="请创建每天早上八点的测试日报，只输出固定的示例内容，不联网。")
            except Exception:
                if corrected:raise
            tasks=app.background.get()["items"]
            if corrected:
                assert len(tasks)==1 and tasks[0]["result_contract"]=="report"
                assert app.background.get(tasks[0]["id"])["runs"]==[]
            else:
                assert tasks==[]
                with app.store.connect() as db:
                    latest=db.execute("SELECT status,detail FROM message WHERE role='用户' ORDER BY id DESC LIMIT 1").fetchone()
                assert latest["status"]=="失败"
        finally:
            app.close()


def test_repair_never_turns_monitor_into_periodic_report_and_dedups(tmp_path,vault,monkeypatch):
    store=Store(tmp_path)
    trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    prompts=[]
    def adversarial_model(prompt):
        prompts.append(prompt)
        return '{"action":"report_event_v1"}'
    tasks.repair_answer=adversarial_model
    monkeypatch.setattr(background,"check_script",lambda _:None)
    folder=tasks.directory("monitor");folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("fixture",encoding="utf-8")
    task=tasks.save("monitor","VIX阈值监控","v1.ps1",{"kind":"interval","seconds":60})
    for run in ("r1","r2","r3"):
        with store.connect() as db:
            db.execute("INSERT INTO background_run(id,task,state,scheduled) VALUES (?,'monitor','运行中',?)",(run,now().isoformat()))
        tasks._settle(task,run,"失败",None,trust.snapshot()["revision"],diagnostic="协议错误",
            stage="validate",error_code="event_report",repair_eligible=True)
        tasks._repair_tick()
        if tasks.repair_thread:tasks.repair_thread.join(5)
    latest=tasks.get("monitor")
    assert len(prompts)==1 and "Allowed correction: review" in prompts[0]
    assert latest["revision"]==task["revision"] and latest["output_adapter"] is None
    assert len(latest["repairs"])==1 and latest["repairs"][0]["state"]=="待处理"
    with store.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0]==1
    tasks.close()


def test_confirmed_prelaunch_retry_budget_survives_restart(tmp_path,vault,monkeypatch):
    store=Store(tmp_path)
    trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    monkeypatch.setattr(background,"check_script",lambda _:None)
    folder=tmp_path/"tasks"/"launch-test";folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("fixture",encoding="utf-8")
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    task=tasks.save("launch-test","启动测试","v1.ps1",{"kind":"interval","seconds":60})
    slot=task["due"]
    for i in range(3):
        next_due=(now()+timedelta(minutes=10)).isoformat()
        with store.connect() as db:
            db.execute("UPDATE background_task SET due=? WHERE id=?",(next_due,task["id"]))
            db.execute("INSERT INTO background_run(id,task,state,scheduled) VALUES (?,?,'运行中',?)",(str(i),task["id"],slot))
        tasks._settle(task,str(i),"失败",None,diagnostic="无法启动 PowerShell。",retry_slot=True,stage="launch",error_code="launch")
        assert tasks.get(task["id"])["due"]==(slot if i<2 else next_due)
        tasks.close()
        tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    tasks.close()


def test_model_analysis_retry_is_bounded_and_persistent(tmp_path,vault,monkeypatch):
    from datetime import datetime,timezone
    stamp = datetime(2026,12,25,0,0,tzinfo=timezone.utc)
    monkeypatch.setattr(background,"now",lambda:stamp)
    store=Store(tmp_path);trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    monkeypatch.setattr(background,"check_script",lambda _:None)
    calls=[]
    def unavailable(prompt):
        calls.append(prompt)
        raise RuntimeError("synthetic unavailable")
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event());tasks.repair_answer=unavailable
    folder=tasks.directory("test");folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("fixture",encoding="utf-8")
    task=tasks.save("test","天气日报","v1.ps1",{"kind":"interval","seconds":60},delivery="silent")
    with store.connect() as db:
        db.execute("INSERT INTO background_run(id,task,state,scheduled) VALUES ('r','test','运行中',?)",(stamp.isoformat(),))
    tasks._settle(task,"r","失败",None,trust.snapshot()["revision"],diagnostic="协议错误",
        stage="validate",error_code="event_report",repair_eligible=False)
    tasks._repair_tick();tasks.repair_thread.join(5)
    assert tasks.get("test")["repair"]["state"]=="待修复"
    tasks.close();tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event());tasks.repair_answer=unavailable
    tasks._repair_tick()
    assert len(calls)==1
    stamp+=timedelta(seconds=31)
    tasks._repair_tick();tasks.repair_thread.join(5)
    assert len(calls)==2 and tasks.get("test")["repair"]["state"]=="待处理"
    tasks._repair_tick()
    assert len(calls)==2
    tasks.close()


def test_client_event_failure_after_commit_does_not_relabel_run(tmp_path,vault,monkeypatch):
    from types import SimpleNamespace
    store=Store(tmp_path);trust=ExecutionTrust(store)
    trust.grant(0,{item["id"]:item["version"] for item in trust.snapshot()["capabilities"]})
    def emit(*_):
        raise RuntimeError("client event disconnected")
    tasks=BackgroundTasks(store,trust,vault,lambda *_:None,Event())
    monkeypatch.setattr(background,"check_script",lambda _:None)
    folder=tasks.directory("test");folder.mkdir(parents=True)
    (folder/"v1.ps1").write_text("fixture",encoding="utf-8")
    task=tasks.save("test","报告","v1.ps1",{"kind":"interval","seconds":60})
    tasks.emit=emit
    monkeypatch.setattr(background.shutil,"which",lambda _:"fixture")
    output=json.dumps({"kind":"conversation","key":"unique","source":"local","text":"完成"}).encode()
    monkeypatch.setattr(background.subprocess,"Popen",lambda *a,**kw:SimpleNamespace(
        communicate=lambda **kw:(output,b""),poll=lambda:0,returncode=0))
    tasks.action("test","run",task["revision"])
    wait(lambda:tasks.get("test")["runs"][0]["state"]=="完成" and "test" not in tasks.running)
    assert tasks.get("test")["runs"][0]["delivery_state"]=="delivered"
    with store.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0]==1
    tasks.close()
