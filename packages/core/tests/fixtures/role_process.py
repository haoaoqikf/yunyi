"""Isolated role-process launcher for real HTTP, websocket and node acceptance.

Only platform APIs unavailable on Linux and credentials for the isolated test
database are substituted; the production gateway, worker and desktop adapter
run through their real code paths.
"""
import os
from pathlib import Path
import sys
from types import ModuleType

if os.name != "nt":
    for name in ("win32api", "win32con", "win32job"):
        sys.modules[name] = ModuleType(name)

from yunyi_core import role_server
from yunyi_core.role_worker import run_worker
from yunyi_core.role_client import run_client
from yunyi_core.service import Service
from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.storage import save_setting

class Vault:
    def __init__(self):
        self.data = {}
    def get(self, id):
        return self.data.get(id)
    def put(self,id,value):
        if value:
            self.data[id]=value
        else:
            self.data.pop(id,None)


def server(data, work):
    if os.environ.get("ROLE_TEST_MOBILE_LOOPBACK")=="1":
        # Sandbox lacks a real NIC; test TLS and authentication on loopback.
        from ipaddress import ip_network
        from yunyi_core import role_mobile
        role_mobile.interfaces=lambda:{"127.0.0.1":ip_network("127.0.0.0/8")}
    key = os.environ.pop("ROLE_TEST_KEY", "fixture-key")
    provider_url = os.environ["ROLE_TEST_PROVIDER"]
    model_id = os.environ.get("ROLE_TEST_MODEL", "fake")
    original = role_server.gateway
    def factory(directory, emit, **kwargs):
        vault=Vault()
        service=Service(directory,emit,vault,discovery_feeds=(),discovery_explore=False,**kwargs)
        service.discovery.tick=lambda:None
        if service.discovery.ranking:
            service.discovery.ranking.tick=lambda:None
        service.config.set("local_workspace",str(work))
        # The actual ACP transport and process are exercised with a synthetic
        # stdio agent, not the user's installed coding tools.
        script = Path(__file__).with_name("acp_agent.py")
        service.tasks.catalog.resolve = lambda *_: (sys.executable, [str(script)])
        def process_smoke():
            from yunyi_core.remote_execution import RemoteProcess
            process = RemoteProcess(service.runtime.worker_broker,
                [sys.executable, "-c", "print('worker-process-verified')"], work, os.environ.copy())
            raw,_=process.communicate(timeout=8)
            return {"output":raw.decode().strip(),"exit":process.returncode}
        service.handlers["fixture.process_smoke"]=process_smoke
        with service.store.connect() as db:
            saved=db.execute("SELECT id FROM provider WHERE name='角色验收'").fetchone()
        if saved:
            vault.put(saved["id"],key)
        else:
            pid=service.providers.save({"name":"角色验收","api":"openai","base_url":provider_url,
                                        "models":[{"id":model_id,"context_window":262144}]},key=key)["id"]
            service.providers.select(pid,model_id)
        with service.store.connect() as db:
            save_setting(db,"execution_trust",{"revision":1,"granted":{k:v[0] for k,v in CAPABILITIES.items()}})
        return service
    role_server.gateway=lambda data,desc,**kwargs: original(data,desc,service_factory=factory,**kwargs)
    role_server.run_server(data)

if __name__=="__main__":
    role, data, work=sys.argv[1],Path(sys.argv[2]),Path(sys.argv[3])
    if role=="server":
        if os.environ.get("ROLE_TEST_WEB_FIXTURE") == "1":
            from fake_provider import FakeProvider
            steps = [
                {"kind":"tool","name":"write_file","args":{"path":"web-result.txt","content":"网页端实际任务完成"}},
                {"kind":"text","text":"网页端实际任务完成。"},
                {"kind":"tool","name":"create_web_artifact","args":{
                    "name":"web-test.html","inline_visual":True,
                    "html":"<!doctype html><html><body><button onclick=\"document.getElementById('out').textContent='执行成功'\">点按测试</button><p id='out'>等待</p></body></html>"}},
                {"kind":"text","text":"已生成内嵌网页。"},
            ]
            with FakeProvider("openai", steps) as provider:
                os.environ["ROLE_TEST_PROVIDER"] = provider.base_url
                server(data,work)
        else:
            server(data,work)
    elif role=="worker":
        run_worker(data)
    elif role=="client":
        run_client(data)
