import hashlib
import json
import logging
import os
import re
from functools import partial
from pathlib import Path
from threading import Event, Lock, Thread
from uuid import uuid4

from .local_reminder import requested_local_reminder
from .agent.runtime import Runtime
from .agent.tools import WORKSPACE_CONTINUATION
from .agent.trust import RULES_SETTING, TRASH_OPERATION
from . import work_scene
from . import basic_memory, checkpoints, memory_learning, task_board, workspace_history
from .config import Config
from .conversation import Conversation, compact_timeline_messages, locate, timeline
from .composer_input import validate_text
from .submission_receipts import SubmissionReceipts
from .acp_catalog import CATALOG as ACP_EXECUTORS, default_preference, explicit_agent, explicit_request
from .delegation import Delegations, default_executor
from .data_workbench import DataWorkbenches
from .supply_analysis import SupplyAnalyses
from .errors import UserError
from .execution_trust import ExecutionTrust
from .high_impact import HighImpactActions
from .background import BackgroundTasks
from .discovery import CATALOG, REQUEST as DISCOVERY_REQUEST, Discovery
from .discovery_value import COMMAND as DISCOVERY_VALUE_COMMAND, GOAL, TASK, local_summary
from .providers import Providers, Vault
from .storage import Store, message, save_setting, setting
from .surfaces import ACTION_IDS, PENDING, Surfaces
from .resources import Resources


def explicit_preference(text):
    """只将直接向云仪发出的祈使句识别为保存请求。"""
    match = re.fullmatch(
        r"(?:请(?:你)?(?:帮我)?|帮我)?记住\s*[：:，,]?\s*(.+)", text.strip(), re.S
    )
    if match:
        rule = match[1].strip()
    else:
        # Standing presentation requests can be spoken as naturally as a preference.
        # One-off instructions and requests for background work remain ordinary chat.
        rule = text.strip()
        if (not re.match(r"^(?:请)?(?:以后|今后|从现在起|默认)", rule)
                or not re.search(r"回答|回复|解释|总结|周报|汇报|讲解|技术问题|先给例子|先举例", rule)
                or not re.search(r"简短|精简|简洁|详细|深入|通俗|简单|大白话|先讲|先给|先举|举例|中英文|中文|英文|ELI5", rule, re.I)
                or re.search(r"定时|提醒|跟踪|监控|每[天日周月]|自动|发送|上传|写入|删除|执行", rule)):
            return None
    if (
        not rule
        or rule[0] in "了的过着吗：:，,"
        or re.search(r"[?？]|什么|怎么|怎样|如何|是否|能否|哪个|哪里|哪些|几次|多少|谁|(?:吗|么)[。！!]*$", rule)
        or re.match(r"一词|这个词|这两个字|(?:请)?(?:不要|别|不用|无需)(?:帮我)?(?:记住|记录|保存)", rule)
    ):
        return None
    return rule


class Service:
    def __init__(self, directory, emit, vault=None, *, defer_polling=False, high_impact_handlers=None,
                 discovery_feeds=None, discovery_fetch=None, discovery_explore=None, structured_domains=None):
        self.store = Store(directory)
        self.resources = Resources(self.store)
        if vault is None:
            # 数据目录可用于独立验收。凭据命名空间随数据库备份，空库获得新标识。
            with self.store.connect() as db:
                db.execute(
                    "INSERT OR IGNORE INTO settings(name,value) VALUES ('vault',json_quote(?))",
                    (str(uuid4()),),
                )
                vault = Vault("yunyi/" + setting(db, "vault"))
        self.emit = emit
        self.workbenches = DataWorkbenches(self.store, self.emit)
        self.trust = ExecutionTrust(self.store)
        self.supply_analyses = SupplyAnalyses(self.store, self.resources, self.trust, self.emit, domains=structured_domains)
        self.trust_actions = Lock()
        self.decision_actions = Lock()
        self.high_impact = HighImpactActions(self.store, high_impact_handlers)
        self.high_impact_actions = Lock()
        self.config = Config(self.store, vault)
        self.surfaces = Surfaces(self.store, self._publish)
        self.surfaces.bind("run", self._run_payload)
        self.surfaces.bind("tasks", self._tasks_payload)
        self.providers = Providers(self.store, vault)
        self.poll_wake = Event()
        self.background = BackgroundTasks(self.store, self.trust, vault, emit, self.poll_wake)
        self.background.repair_answer = self.providers.answer_background_repair
        self.discovery = Discovery(
            self.background, discovery_feeds, discovery_fetch, value_answer=self.providers.answer_discovery,
            intent_answer=partial(self.providers.answer_discovery, intent=True),
            explore=self.providers.explore_discovery if discovery_explore is None else discovery_explore,
        )
        self.tasks = Delegations(
            self.store, emit, config=self.config, surfaces=self.surfaces, trust=self.trust,
        )
        self.runtime = Runtime(
            self.store,
            vault,
            self.config,
            surfaces=self.surfaces,
            trust=self.trust,
            background=self.background,
            prepare_delegation=self._prepare_agent_delegation,
            remember=lambda rule, item, question: self.chat.remember_tool(
                rule, item, question
            ),
            memories=lambda: self.chat.memories(),
            revise_memory=lambda id, rule: self.chat.revise_memory(id, rule),
            disable_memory=lambda id: self.chat.disable_memory(id),
            resources=self.resources,
        )
        self.stop = Event()
        self.cognition_wake = Event()
        self.chat = Conversation(
            self.store, self.providers, emit, self.runtime,
            on_completed=self.cognition_wake.set,
            resources=self.resources,
        )
        self.runtime.interrupt_unfinished()
        self.worker = Thread(target=self._poll, daemon=True)
        self.cognition = Thread(target=self._compact_history, daemon=True)
        self.cognition.start()
        self.cognition_wake.set()
        self.submission_receipts = SubmissionReceipts(self.store)
        self.handlers = {
            "status": lambda: {"ready": True},
            "timeline": self.timeline,
            "history.search": self.history_search,
            "history.inspect": self.history_inspect,
            "history.question_body": self.history_question_body,
            "history.answer_body": self.history_answer_body,
            "runs.overview": self.runs_overview,
            "runs.inspect": self.runs_inspect,
            "background.stop_run": self.background.stop_run,
            "resource.get": self.resource_get,
            "workspace.open_content": self.open_workspace_content,
            "workspace.plan_layout": self.plan_workspace_layout,
            "panel.open_table": self.open_table_panel,
            "resource.preview_table": self.preview_registered_table,
            "browser.open": self.open_external,
            "settings": self.settings,
            "provider.save": partial(self._change_provider, self.providers.save),
            "provider.delete": partial(self._change_provider, self.providers.delete),
            "provider.select": partial(self._change_provider, self.providers.select),
            "provider.test": self.providers.test,
            "background.save": self.background.save,
            "background.get": self.background.get,
            "background.action": self.background.action,
            "discovery.dismiss": self.dismiss_discovery,
            "chat.send": self.send,
            "chat.submission_status": self.submission_receipts.status,
            "chat.retry": self.chat.retry,
            "chat.retry_flowchart": self.chat.retry_flowchart,
            "chat.retry_web_source": self.chat.retry_web_source,
            "chat.chart_style": self.chat.chart_style,
            "chat.figure_layout": self.chat.figure_layout,
            "chat.stop": self.chat.stop,
            "workbench.update": self.workbenches.update,
            "workbench.get": self.workbenches.get,
            "structured.get": self.structured_get,
            "structured.compare": self.supply_analyses.compare,
            "structured.action": self.supply_analyses.action,
            "memory.save": self.chat.memory,
            "workspace.configure": self.configure_workspace,
            "config.list": lambda: {"items": self.config.snapshot()},
            "config.undo": lambda change=None: self.config.undo(change),
            "config.history": lambda limit=20: {"items": self.config.history(limit)},
            "surface.act": self.act,
            "agent.cancel": self.cancel,
            "trust.emergency_stop": self.emergency_stop,
            "acp.status": self.tasks.status,
            "acp.default": self.tasks.choose_default,
            "acp.install": self.tasks.install,
            "acp.probe": self.tasks.probe,
            "adapter.configure": self.tasks.configure,
            "task.prepare": self.tasks.prepare,
            "task.confirm": self.confirm_delegation,
            "task.permission": self.tasks.decide,
            "task.cancel": lambda id: self.tasks.decide(id),
        }
        if not defer_polling:
            self.start_polling()

    def start_polling(self):
        self.worker.start()

    def _publish(self, row):
        """实例变化按合并窗口送达；集合仍由整页读取决定，事件只更新已知实例。"""
        self.emit(
            "surface.updated",
            {"surface": self.surfaces.project(row, self.tasks.pending_keys())},
        )

    def _run_payload(self, id):
        """执行进度只取可核对的事实：阶段、已完成调用数与最近一步。"""
        try:
            run = int(id.removeprefix("run:"))
        except ValueError:
            return None
        with self.store.connect() as db:
            row = db.execute(
                "SELECT state,workdir FROM agent_run WHERE id=?", (run,)
            ).fetchone()
            if row is None:
                return None
            calls = db.execute(
                "SELECT COUNT(*) FROM agent_step WHERE run=? AND kind='result'", (run,)
            ).fetchone()[0]
            step = db.execute(
                "SELECT title FROM agent_step WHERE run=? AND kind='tool' ORDER BY seq DESC LIMIT 1",
                (run,),
            ).fetchone()
        return {
            "state": row["state"],
            "calls": calls,
            "step": step["title"] if step else "",
            "workdir": row["workdir"] or "",
        }

    def _tasks_payload(self, id):
        """任务总览：只列其他正在执行或等待中的任务。"""
        question = id.removeprefix("tasks:")
        current = int(question) if question.isdecimal() else 0
        with self.store.connect() as db:
            items = [
                {
                    "label": row["goal"][:80],
                    "state": row["state"],
                    "calls": 0,
                }
                for row in db.execute(
                    """SELECT goal,state FROM delegation
                       WHERE state IN ('等待确认','执行中') ORDER BY id DESC LIMIT 5"""
                )
            ]
            for row in db.execute(
                """SELECT r.id,r.state,m.body FROM agent_run r
                   JOIN message m ON m.id=r.question
                   WHERE r.state IN ('执行中','等待授权') AND r.question<>?
                   ORDER BY r.id DESC LIMIT 5""",
                (current,),
            ):
                calls = db.execute(
                    "SELECT COUNT(*) FROM agent_step WHERE run=? AND kind='result'",
                    (row["id"],),
                ).fetchone()[0]
                items.append(
                    {
                        "label": row["body"][:80],
                        "state": row["state"],
                        "calls": calls,
                    }
                )
        return {"items": items[:5]}

    def configure_workspace(self, path=""):
        return {"workspace": self.config.set("local_workspace", path or "")["value"]}

    def prepare_high_impact(self, question, operation_id, kind, args):
        """受信任的适配器调用；不注册模型工具或 IPC 的直接执行入口。"""
        with self.high_impact_actions:
            with self.store.connect() as db:
                if db.execute("SELECT 1 FROM message WHERE id=? AND role='用户'", (question,)).fetchone() is None:
                    raise UserError("找不到发起操作的用户消息。")
            if kind == "mail.send" and isinstance(args, dict) and isinstance(args.get("attachments"), list):
                self._validate_high_impact_attachments(args["attachments"])
            action = self.high_impact.prepare(operation_id, kind, args)
            if action["state"] != "prepared":
                return action
            id = "high-impact:" + action["id"]
            ref = action["id"] + ":" + action["fingerprint"]
            current = self.surfaces.get(id)
            if current and current["message"] == question and current["ref"] == ref:
                return action
            payload = action["payload"]
            if kind == "mail.send":
                title, confirm = "发送邮件前确认", "确认发送"
                targets = [
                    "发件账号：" + payload["account"],
                    "收件人：" + "、".join(payload["to"]),
                    "抄送：" + ("、".join(payload["cc"]) or "无"),
                    "密送：" + ("、".join(payload["bcc"]) or "无"),
                    "主题：" + payload["subject"],
                    "附件：" + ("、".join(item["name"] for item in payload["attachments"]) or "无"),
                ]
                preview = payload["body"]
            else:
                title, confirm = "提交支付前确认", "确认支付"
                currency, amount = payload["currency"], payload["amount_minor"]
                if currency in {"CNY", "USD", "EUR", "GBP", "HKD"}:
                    shown = f"{amount // 100}.{amount % 100:02d} {currency}"
                elif currency in {"JPY", "KRW"}:
                    shown = f"{amount} {currency}"
                else:
                    shown = f"{amount} {currency}（最小货币单位）"
                targets = ["商家：" + payload["merchant"], "订单：" + payload["order"],
                           "金额：" + shown, "支付方式：" + payload["payment_method"]]
                preview = None
            self.surfaces.open(id, "decision", "high-impact", question,
                {"title": title, "choices": [confirm, "取消"], "target": targets, "preview": preview},
                ref=ref, container="modal")
            return action

    def _validate_high_impact_attachments(self, items, *, verify_bytes=False):
        for item in items:
            if not isinstance(item, dict) or not self.resources.allowed(item.get("id"), item.get("version")):
                raise UserError("附件尚未关联到对话。")
            id, version = item["id"], item["version"]
            ref = self.resources.metadata(id, version)
            if ref["digest"] != item.get("digest") or ref["name"] != item.get("name"):
                raise UserError("邮件附件已变化，请重新准备。")
            if verify_bytes and hashlib.sha256(self.resources.read(id, version)).hexdigest() != ref["digest"]:
                raise UserError("邮件附件内容已变化，请重新准备。")

    def _act_high_impact(self, id, action, revision):
        with self.high_impact_actions:
            row = self.surfaces.get(id)
            actions = [item["id"] for item in self.surfaces.actions(row)]
            if revision != row["revision"] or action not in actions:
                return {"applied": False, "surface": self.surfaces.project(row)}
            operation, fingerprint = row["ref"].rsplit(":", 1)
            if action == "choose_0":
                pending = self.high_impact.get(operation)
                if pending["fingerprint"] == fingerprint and pending["state"] == "prepared" and pending["kind"] == "mail.send":
                    self._validate_high_impact_attachments(pending["payload"]["attachments"], verify_bytes=True)
            result = (self.high_impact.confirm if action == "choose_0" else self.high_impact.cancel)(
                operation, fingerprint,
            )
            label = {
                "succeeded": ("已完成", "服务已确认操作完成。"),
                "cancelled": ("已取消", "没有执行这项操作。"),
            }.get(result["state"], ("待核实", "操作状态未知，不会自动重试。"))
            self.surfaces.finish(id, *label)
            return {"applied": True, "surface": self.surfaces.project(self.surfaces.get(id))}

    @staticmethod
    def _reveal_delivery(path):
        directory = Path(path).parent
        if not directory.is_dir() or not hasattr(os, "startfile"):
            raise UserError("当前无法打开所在目录。")
        try:
            os.startfile(str(directory))
        except OSError as exc:
            raise UserError("无法打开所在目录。") from exc

    def act(self, id, action, revision=None, value=None, via=None):
        """交互实例的唯一动作入口：判定、并发与副作用校验都经过这里。

        版本不一致或实例已结束时返回当前实例而不是报错：错误响应只能带一段文字，
        界面还得再取一次；直接回实例就能自愈。
        """
        if not isinstance(action, str):
            raise UserError("这个操作无法在这里处理。")
        row = self.surfaces.get(id)
        if row is None:
            raise UserError("该操作已结束。")
        if row["kind"] == "execution_trust":
            with self.trust_actions:
                result, continuation = self._act_trust(id, action, revision)
            if continuation is not None:
                if isinstance(continuation, tuple):
                    self.tasks.confirm(*continuation)
                else:
                    self.chat.resume(continuation, None, True)
                result["surface"] = self.surfaces.project(self.surfaces.get(id))
            return result
        if revision is not None and revision != row["revision"]:
            return {"applied": False, "surface": self.surfaces.project(row, self.tasks.pending_keys())}
        if row["kind"] == "approval" and json.loads(row["payload"]).get("executor_options") is not None:
            return self._act_executor(row, action, revision)
        if action not in ACTION_IDS.get(row["kind"], ()):
            raise UserError("这个操作无法在这里处理。")
        payload = json.loads(row["payload"] or "{}")
        if row["kind"] == "file":
            if revision != row["revision"] or not self.surfaces.actions(row):
                return {"applied": False, "surface": self.surfaces.project(row)}
            self._reveal_delivery(payload["path"])
            return {"applied": True, "surface": self.surfaces.project(row)}
        if row["state"] != PENDING:
            return {"applied": False, "surface": self.surfaces.project(row, self.tasks.pending_keys())}
        if row["kind"] == "decision" and row["origin"] == "high-impact":
            return self._act_high_impact(id, action, revision)
        if row["kind"] == "decision":
            with self.decision_actions:
                row = self.surfaces.get(id)
                actions = [item["id"] for item in self.surfaces.actions(row)]
                if revision != row["revision"] or action not in actions:
                    return {"applied": False, "surface": self.surfaces.project(row)}
                self.chat.resume(row["run"], row["ref"].split(":", 1)[1], actions.index(action))
        elif row["kind"] == "run":
            self.cancel(int(id.removeprefix("run:")))
        elif row["kind"] == "approval":
            self._decide(row, payload, action)
        else:
            if not self._configure(row, payload, action, value, via):
                return {"applied": False, "surface": self.surfaces.project(self.surfaces.get(id))}
        current = self.surfaces.get(id)
        return {
            "applied": True,
            "surface": self.surfaces.project(current, self.tasks.pending_keys()),
        }

    def _act_executor(self, row, action, revision):
        actions = self.surfaces.actions(row, self.tasks.pending_keys())
        allowed = [item["id"] for item in actions]
        if revision != row["revision"] or action not in allowed:
            return {"applied": False, "surface": self.surfaces.project(row, self.tasks.pending_keys())}
        payload = json.loads(row["payload"])
        option = payload["executor_options"][allowed.index(action)]
        self.tasks.decide(payload["task"], payload["permission"], option=option["id"])
        return {
            "applied": True,
            "surface": self.surfaces.project(self.surfaces.get(row["id"]), self.tasks.pending_keys()),
        }

    def _prepare_agent_delegation(self, goal, item, question):
        with self.store.connect() as db:
            row = db.execute("SELECT body FROM message WHERE id=? AND role='用户'", (question,)).fetchone()
        target = explicit_agent(row["body"]) if row else None
        return self.tasks.prepare(goal, item=item, executor=target or "")

    def confirm_delegation(self, id, directory, executor=None):
        with self.trust_actions:
            if not self.trust.permits("delegation"):
                path, _, selected = self.tasks.check_directory(directory, id, executor)
                with self.store.connect() as db:
                    task = db.execute("SELECT item,state FROM delegation WHERE id=?", (id,)).fetchone()
                    if task is None or task["state"] not in ("等待确认", "中断", "已取消"):
                        raise UserError("该委托当前无法启动。")
                    anchor = message(db, "委托", "等待全局执行授权。", task["item"], detail={"task": id})
                self.surfaces.open(
                    f"trust-delegation:{id}", "execution_trust", "execution_trust", anchor,
                    {"mode": "grant", "task": id, "directory": path, "executor": selected, **self.trust.snapshot()},
                )
                self.emit("timeline", {})
                return {}
            result = self.tasks.confirm(id, directory, executor)
            card = self.surfaces.get(f"trust-delegation:{id}")
            if card and card["state"] == PENDING:
                self.surfaces.finish(card["id"], "已完成", "已使用当前全局授权启动委托。")
            return result

    def emergency_stop(self):
        with self.trust_actions:
            result = self._revoke_execution()
        self.emit("timeline", {})
        return result

    def _revoke_execution(self, revision=None):
        result = self.trust.revoke(revision)
        with self.store.connect() as db:
            waiting = [row[0] for row in db.execute(
                "SELECT id FROM agent_run WHERE state='等待授权'",
            )]
            delegated = [dict(row) for row in db.execute(
                """SELECT id,payload FROM surface WHERE kind='execution_trust' AND state=?
                   AND id LIKE 'trust-delegation:%'""", (PENDING,),
            )]
            for row in delegated:
                task = json.loads(row["payload"])["task"]
                db.execute(
                    "UPDATE delegation SET state='已取消' WHERE id=? AND state IN ('等待确认','中断')",
                    (task,),
                )
        for run in waiting:
            self.runtime.cancel(run)
        for row in delegated:
            self.surfaces.finish(row["id"], "已取消", "授权已撤回，委托已取消。")
        self.surfaces.refresh_all("tasks")
        result["queued_cancelled"] = len(waiting) + len(delegated)
        return result

    def _expire_trust_locked(self):
        changed = False
        for card in self.surfaces.due_trust():
            payload = json.loads(card["payload"])
            if payload["mode"] == "status":
                self.surfaces.finish(card["id"], "已完成")
            else:
                if card["run"] is not None:
                    self.runtime.cancel(card["run"])
                elif task := payload.get("task"):
                    with self.store.connect() as db:
                        db.execute("UPDATE delegation SET state='已取消' "
                                   "WHERE id=? AND state IN ('等待确认','中断')", (task,))
                    self.surfaces.refresh_all("tasks")
                self.surfaces.finish(card["id"], "已过期", "已过期，未修改授权。")
            changed = True
        return changed

    def _expire_trust(self):
        with self.trust_actions:
            return self._expire_trust_locked()

    def _act_trust(self, id, action, revision):
        self._expire_trust_locked()
        row = self.surfaces.get(id)
        if row["revision"] != revision or action not in {
            item["id"] for item in self.surfaces.actions(row)
        }:
            return {"applied": False, "surface": self.surfaces.project(row)}, None
        payload = json.loads(row["payload"])
        current = self.trust.snapshot()
        continuation = None
        if action == "cancel_task":
            if task := payload.get("task"):
                with self.store.connect() as db:
                    db.execute(
                        "UPDATE delegation SET state='已取消' WHERE id=? AND state IN ('等待确认','中断')",
                        (task,),
                    )
                self.surfaces.finish(id, "已取消", "委托已取消。")
                self.surfaces.refresh_all("tasks")
                self.emit("timeline", {})
            elif payload.get("standalone"):
                self.surfaces.finish(id, "已取消", "已取消开启授权。")
                self.emit("timeline", {})
            else:
                self.cancel(row["run"])
            applied = True
        elif payload["revision"] != current["revision"] or (
            action == "grant_all" and payload.get("capabilities") != current["capabilities"]
        ):
            if payload["mode"] == "grant":
                self.surfaces.update(id, payload={**payload, **current})
            else:
                self.surfaces.finish(id, "已过期", "授权状态已变化，请重新查看。")
            applied = False
        elif action == "grant_all":
            scope = {item["id"]: item["version"] for item in payload["capabilities"]}
            self.trust.grant(payload["revision"], scope)
            self.discovery.changed()
            self.poll_wake.set()
            self.surfaces.finish(id, "已完成", "已永久授权全部功能。")
            continuation = (payload["task"], payload["directory"], payload.get("executor")) if payload.get("task") else row["run"]
            applied = True
        elif action == "revoke_all":
            self._revoke_execution(payload["revision"])
            self.surfaces.finish(id, "已完成", "已撤回全部授权。")
            applied = True
        elif action == "cancel":
            self.surfaces.finish(id, "已取消", "已取消撤回。")
            applied = True
        else:
            raise UserError("该任务的授权请求已结束。")
        return {"applied": applied, "surface": self.surfaces.project(self.surfaces.get(id))}, continuation

    def _show_trust(self, text, mode):
        existing = None
        with self.trust_actions:
            self._expire_trust_locked()
            current = self.trust.snapshot()
            body = {"status": "当前执行授权", "revoke": "请确认是否撤回全部授权。",
                    "grant": "请确认是否开启全局执行授权。"}[mode]
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                if mode != "status":
                    existing = db.execute(
                        """SELECT message FROM surface WHERE kind='execution_trust' AND state=?
                           AND json_extract(payload,'$.mode')=?
                           AND json_extract(payload,'$.revision')=?
                           AND (json_extract(payload,'$.standalone')=1 OR ?='revoke')
                           ORDER BY id LIMIT 1""", (PENDING, mode, current["revision"], mode),
                    ).fetchone()
                question = message(db, "用户", text)
                reply = message(db, "云仪", "已有一项授权变更等待确认。" if existing else body,
                                reply_to=question)
                if not existing:
                    self.surfaces.open(f"trust:{question}", "execution_trust", "execution_trust",
                                       question, {"mode": mode, **current,
                                                  **({"standalone": True} if mode == "grant" else {})},
                                       db=db, state="已完成" if mode == "status" else PENDING)
        self.emit("timeline", {})
        return {"id": question, "reply_id": reply,
                **({"locate_message": existing["message"]} if existing else {})}

    def _decide(self, row, payload, action):
        """审批决定仍交给原执行路径；委托路径的决定记录写在这里，避免两处写入。"""
        allow = action == "allow"
        if payload.get("run") is not None:
            self.chat.resume(payload["run"], payload["tool_call_id"], allow)
            return
        self.tasks.decide(payload["task"], payload["permission"], allow)
        self.surfaces.finish(
            row["id"],
            "允许" if allow else "拒绝",
            "已允许本次操作" if allow else "已拒绝本次操作",
        )

    def _configure(self, row, payload, action, value, via):
        """配置实例的唯一写入通道：值由界面直接提交，不经过模型。"""
        with self.config.lock:
            # 旧窗口直接提交也必须先校验表单期限，不依赖时间线刷新。
            self.surfaces.expire_configs()
            current = self.surfaces.get(row["id"])
            if current["state"] != PENDING or current["revision"] != row["revision"]:
                return False
            if action == "cancel":
                self.surfaces.finish(row["id"], "已取消", "已取消")
                self.emit("timeline", {})
                return True
            if via not in ("form", "secret"):
                raise UserError("这项配置需要通过界面提交。")
            item = self.config.item(payload.get("item", ""))
            if row["ref"] == WORKSPACE_CONTINUATION:
                self.surfaces.finish(row["id"], "已取消", "旧工作目录表单已停用；可直接在对话里告诉我本次项目。")
                self.emit("timeline", {})
                return True
            if item.secret != (via == "secret"):
                raise UserError(
                    "请通过安全输入框提交这项配置。"
                    if item.secret
                    else "这项配置不需要安全输入。"
                )
            if not item.secret and row["ref"] != self.config.form_ref(item):
                self.surfaces.finish(row["id"], "已过期", "配置已变化，请重新打开表单。")
                self.emit("timeline", {})
                return False
            result = self.config.set(item.name, value, origin="用户")
            body = (
                f"已保存{item.label}。"
                if item.secret
                else self._change_text(item, result)
            )
            self.surfaces.update(
                row["id"],
                state="已完成",
                outcome="已配置" if result["configured"] else "已清除",
                payload={**payload, "filled": True},
                decided=True,
            )
            if row["message"]:
                with self.store.connect() as db:
                    # 原问题已有一条回答，回复位只有一个；配置结果另起一条可回看的记录。
                    message(db, "云仪", body, detail={"config": item.name})
        self.emit("timeline", {})
        return True

    @staticmethod
    def _change_text(item, result):
        if not result["configured"]:
            return f"已清除{item.label}。"
        return f"已设置{item.label}：{result['value']}。"

    def cancel(self, run):
        self.runtime.cancel(run)
        self.emit("timeline", {})
        return {}

    def _set_trash_confirmation(self, text, enabled):
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            rules = set(setting(db, RULES_SETTING, []))
            if enabled:
                rules.add(TRASH_OPERATION)
            else:
                rules.discard(TRASH_OPERATION)
            save_setting(db, RULES_SETTING, sorted(rules))
            question = message(db, "用户", text)
            body = "移入回收站前会请你确认。" if enabled else "已取消移入回收站的强制确认规则。"
            reply = message(db, "云仪", body, reply_to=question)
        self.emit("timeline", {})
        return {"id": question, "reply_id": reply}

    def _discovery_request(self, text, command):
        action = command["action"]
        target = re.sub(r"^https://github\.com/", "", command["target"], flags=re.I)
        name, repo, terms = next(
            (entry for entry in CATALOG if entry[0].casefold() == target.casefold()),
            (target.split("/")[-1], target.lower(), ("*",)),
        )
        with self.store.connect() as db:
            view = self.discovery.watch_context(db, timeline(db)["messages"])
        project = (command["project"] or view["project"] or "").strip()
        if project.casefold() == "yunyi":
            project = "云仪"
        candidates = [w for w in view["watches"] if w["repo"] == repo and (not project or w["project"].casefold() == project.casefold())]
        if not project and len(candidates) == 1:
            project = candidates[0]["project"]
        if not project and action == "关注":
            project = name
        if action == "关注" and view["blocked"]:
            return self._show_trust(text, "grant")
        with self.store.connect() as db:
            question = message(db, "用户", text)
        try:
            if not project:
                body = f"这项关注要归到哪个项目？可以说「为云仪关注 {name}」。"
            elif action == "关注":
                self.discovery.follow(project, repo, terms=list(terms), source=question)
                body = f"已关注「{project}」的 {name} 发布。首次检查只记基线；以后相关更新会出现在左侧「发现」。"
            else:
                watch = next((w for w in view["watches"] if w["repo"] == repo and w["project"].casefold() == project.casefold()), None)
                if watch is None:
                    raise UserError(f"没有找到「{project}」的 {name} 关注。")
                mode, label = {"暂停关注": ("pause", "暂停"), "继续关注": ("resume", "继续"),
                               "停止关注": ("stop", "停止"), "不用关注": ("stop", "停止")}[action]
                self.background.action(watch["task"], mode, watch["revision"])
                self.emit("timeline", {})
                body = f"已{label}「{project}」的 {name} 关注。"
        except (UserError, OSError) as error:
            body = str(error) if isinstance(error, UserError) else "没能更新关注，请检查本机后台任务。"
        with self.store.connect() as db:
            reply = message(db, "云仪", body, reply_to=question)
        self.emit("timeline", {})
        return {"id": question, "reply_id": reply}

    def _discovery_value_command(self, text, intent):
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            question = message(db, "用户", text)
            key, label = (GOAL, "目标") if intent.startswith(("设定发现目标", "清除发现目标")) else (TASK, "任务")
            summary = "" if intent.startswith("清除") else local_summary(re.split("[：:]", intent, maxsplit=1)[1])
            save_setting(db, key, {"text": summary, "version": question})
            body = f"已设定发现{label}：{summary}。" if summary else f"已清除发现{label}。"
            reply = message(db, "云仪", body, reply_to=question)
        self.discovery.changed()
        self.emit("timeline", {})
        return {"id": question, "reply_id": reply}

    def _memory_capacity_report(self, text, item, before):
        with self.store.connect() as db:
            body = basic_memory.capacity_audit(db, item, before)
            question = message(db, "用户", text, item, detail={"memory": True, "memory_capacity_audit": True})
            reply = message(db, "云仪", body, item, reply_to=question, detail={"memory": True})
        self.emit("timeline", {})
        return {"id": question, "reply_id": reply}

    def send(self, text, *args, submission_id=None, **kwargs):
        if submission_id is None:
            result = self._send(text, *args, **kwargs)
        else:
            # Only plain, independent children carry a registration key. Attachments
            # and special focused sends still use their existing paths.
            if args or set(kwargs) - {"work_scene_id"}:
                raise UserError("并行任务不能携带附件或界面引用。")
            validate_text(text)
            fingerprint = hashlib.sha256(json.dumps(
                [text, kwargs.get("work_scene_id")], ensure_ascii=False
            ).encode("utf-8")).hexdigest()
            result = self.submission_receipts.submit(
                submission_id, fingerprint, lambda: self._send(text, **kwargs)
            )
        if result.get("id") is not None:
            local_reminder = False
            if requested_local_reminder(text):
                with self.store.connect() as db:
                    local_reminder = db.execute(
                        "SELECT 1 FROM message WHERE id=? AND json_extract(detail,'$.local_reminder')=1",
                        (result["id"],),
                    ).fetchone() is not None
            if not local_reminder:
                self.discovery.changed()
            self.poll_wake.set()
        return result

    def _send(self, text, item=None, reference=None, focus=None, attachments=None, workbench_id=None, structured_id=None, structured_files=None, panel_change=None, structured_version=None, workbench_version=None, work_scene_id=None, table_context=None, viewport=None, discovery_id=None):
        validate_text(text)
        if discovery_id is not None:
            if (not isinstance(discovery_id, str) or not re.fullmatch(r"change:[a-f0-9]{24}", discovery_id)
                    or any(value is not None for value in (item, reference, focus, workbench_id, structured_id,
                           structured_files, panel_change, structured_version, workbench_version, work_scene_id, table_context))):
                raise UserError("请单独发送当前发现的研究请求。")
            # Research is an explicit new conversation, not a command for the previously open workspace.
            return self.chat.send(text, attachments=attachments, viewport=viewport,
                                  on_registered=lambda: self._process_discovery(discovery_id, text))
        if table_context is not None:
            if attachments or structured_files is not None or panel_change is not None or not isinstance(table_context, dict):
                raise UserError("请单独发送当前表格的分析请求。")
            if set(table_context) != {"id", "version", "sheet", "months"}:
                raise UserError("表格上下文无效。")
            table = self._registered_table(table_context["id"], table_context["version"])
            shown = self.preview_registered_table(**table_context)
            return self.chat.send(text, item, reference, focus, viewport=viewport, table_context={
                "resource": {"id": table["id"], "version": table["version"]},
                "name": table["name"], "sheet": shown["sheets"][shown["sheet"]],
                "columns": [name[:60] for name in shown["columns"][:12]], "filter": shown["filter_note"],
                "sample": [[value[:48] for value in row[:12]] for row in shown["rows"][:16]],
                "sample_row_starts": shown["source_rows"][:16],
                "partial": shown["truncated"] or len(shown["rows"]) > 16 or len(shown["columns"]) > 12
                or any(len(value) > 48 for row in shown["rows"][:16] for value in row[:12]),
            })
        if panel_change is not None:
            if attachments or structured_files is not None or reference is not None:
                raise UserError("一次只能调整一张面板的一个参数。")
            return self.chat.change_panel(text, panel_change)
        if structured_files is not None:
            if attachments:
                raise UserError("本地分析来源不能和其他附件混用，且需要有效的分析问题。")
            return self.supply_analyses.from_chat(text, id=structured_id, files=structured_files,
                                                   version=structured_version)
        scene = None
        if work_scene_id is not None:
            with self.store.connect() as db:
                scene = work_scene.resolve(db, work_scene_id)["id"]
        if attachments:
            # 带图片的消息直接交给对话：登记附件、判断模型能力，再决定是否请求。
            return self.chat.send(text, item, reference, focus, attachments, scene=scene, viewport=viewport)
        intent = text.strip().rstrip("。！？?!")
        if preference := default_preference(intent):
            action, target = preference
            with self.store.connect() as db:
                if action == "status":
                    target = default_executor(db)
                else:
                    save_setting(db, "acp_default_executor", target)
                if target in ACP_EXECUTORS:
                    response = f"编程委托默认使用 {ACP_EXECUTORS[target][0]}。"
                elif action == "clear":
                    response = "已清除默认执行器。下次委托时可在任务卡上选择。"
                else:
                    response = "还没有设置默认执行器。下次委托时可在任务卡上选择。"
                question = message(db, "用户", text, item)
                reply = message(db, "云仪", response, item, reply_to=question)
            self.emit("timeline", {})
            return {"id":question, "reply_id":reply}
        if (scene is None and reference is None and focus is None and structured_id is None
                and workbench_id is None and (delegation := explicit_request(intent))):
            executor, goal = delegation
            return self.tasks.prepare(goal, item=item, executor=executor, source_text=text)
        if DISCOVERY_VALUE_COMMAND.fullmatch(intent):
            return self._discovery_value_command(text, intent)
        if re.fullmatch(r"(?:请)?(?:根据|按)(?:这份|当前)(?:分析|结果)(?:写|生成|起草)(?:一份)?交接草稿", intent):
            return self.supply_analyses.handoff_draft(text, structured_id, version=structured_version)
        if intent == "开启全局执行授权" and not self.trust.permits("background"):
            return self._show_trust(text, "grant")
        if not re.search(r"[?？]", text) and (command := DISCOVERY_REQUEST.fullmatch(intent)):
            return self._discovery_request(text, command)
        if intent in {"查看你的权限", "查看你现在拥有哪些权限", "你现在有哪些权限", "查看当前授权"}:
            return self._show_trust(text, "status")
        if intent in {"撤回你的全部授权", "撤回全部授权", "撤回云仪的全部授权"}:
            return self._show_trust(text, "revoke")
        if intent in {"移入回收站前必须问我", "移入回收站前必须确认"}:
            return self._set_trash_confirmation(text, True)
        if intent in {"取消移入回收站的强制确认", "移入回收站前不必再确认"}:
            return self._set_trash_confirmation(text, False)
        if (audit := basic_memory.capacity_audit_request(intent)) and reference is None:
            return self._memory_capacity_report(text, item, int(audit[1]) if audit[1] else None)
        preference = explicit_preference(text)
        if preference:
            if reference and not item:
                with self.store.connect() as db:
                    item, clarification = locate(db, preference, None, reference)
                if clarification:
                    return self.chat.send(text, reference=reference, focus=focus, viewport=viewport)
            return self.chat.remember(text, preference, item)
        if scene is not None:
            return self.chat.send(text, item, reference, focus, scene=scene, viewport=viewport)
        if structured_id is not None or (item is None and reference is None and focus is None):
            if (analysis := self.supply_analyses.from_chat(text, structured_id, version=structured_version)) is not None:
                return analysis
        if workbench_id is not None or (item is None and reference is None and focus is None):
            if (workbench := self.workbenches.from_chat(text, workbench_id, version=workbench_version)) is not None:
                return workbench
        basis = None
        if structured_id is not None and re.match(r"^(?:请)?(?:根据|按|基于|以|用)(?:这份|当前)(?:分析|结果|工作台)", intent):
            snapshot = self.supply_analyses.get(structured_id, structured_version)["structuredAnalyses"][0]
            if snapshot["status"] != "complete" or not snapshot.get("export"):
                raise UserError("这版分析没有已完成的结果，暂不能用作推演依据。")
            basis = {"id": snapshot["id"], "version": snapshot["version"], "title": snapshot["title"],
                     "summary": snapshot["summary"][:1200], "resource": snapshot["export"]}
        workspace = None
        if type(structured_id) is int and type(structured_version) is int:
            with self.store.connect() as db:
                active = db.execute("SELECT version FROM supply_analysis WHERE id=?", (structured_id,)).fetchone()
            if active and active["version"] == structured_version:
                workspace = {"kind": "structured", "id": structured_id, "version": structured_version}
        elif type(workbench_id) is int and type(workbench_version) is int:
            with self.store.connect() as db:
                active = db.execute("SELECT version FROM data_workbench WHERE id=?", (workbench_id,)).fetchone()
            if active and active["version"] == workbench_version:
                workspace = {"kind": "analysis", "id": workbench_id, "version": workbench_version}
        return self.chat.send(text, item, reference, focus, analysis_basis=basis, workspace=workspace, viewport=viewport)

    def _discovery_model_ready(self, db):
        try:
            return bool(setting(db, "model")) and not self.providers.context_budget(db).compact
        except (UserError, KeyError, ValueError):
            return False

    def _process_discovery(self, id, text):
        # The request has been registered, including any input resources. Consume only
        # its selected, still-visible public change; an unrelated replacement draft
        # or stale ID must not remove another item.
        with self.discovery.inbox_lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            self.discovery.process_research(db, id, text)

    def dismiss_discovery(self, id=None, all=False):
        if type(all) is not bool or (all and id is not None) or (not all and not isinstance(id, str)):
            raise UserError("请选择要忽略的发现。")
        with self.discovery.inbox_lock, self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            self.discovery.dismiss(db, id, all=all)
        self.emit("timeline", {})
        return {"saved": True}

    def runs_overview(self):
        frames = self.chat.active_stages()
        workbenches = self.workbenches.snapshot()
        with self.store.connect() as db:
            return task_board.overview(db, frames, workbenches)

    def runs_inspect(self, question):
        stages = self.chat.active_stages()
        with self.store.connect() as db:
            scene = work_scene.inspect(db, question, stages)
        scene["streams"] = self.chat.snapshots({entry["question"] for entry in scene["progress"]
                                                 if entry["state"] in ("running", "waiting")})
        return {"workScene": scene}

    def history_search(self, query="", before=None):
        with self.store.connect() as db:
            return workspace_history.search(db, query, before)

    def history_inspect(self, kind, id, before=None):
        with self.store.connect() as db:
            return workspace_history.inspect(db, kind, id, before)

    def history_question_body(self, id):
        if type(id) is not int or not 0 < id <= 9223372036854775807:
            raise UserError("历史提问编号无效。")
        with self.store.connect() as db:
            row = db.execute("SELECT body FROM message WHERE id=? AND role='用户'", (id,)).fetchone()
        if row is None:
            raise UserError("这条历史提问已找不到。")
        return {"questionBody": {"id": id, "body": row["body"]}}

    def history_answer_body(self, id):
        if type(id) is not int or not 0 < id <= 9223372036854775807:
            raise UserError("历史回答编号无效。")
        with self.store.connect() as db:
            row = db.execute(
                """SELECT a.body FROM message a JOIN message q ON q.id=a.reply_to
                   WHERE a.id=? AND a.role='云仪' AND q.role='用户'""", (id,),
            ).fetchone()
        if row is None:
            raise UserError("这条历史回答已找不到。")
        return {"answerBody": {"id": id, "body": row["body"]}}

    def structured_get(self, id, version=None):
        result = self.supply_analyses.get(id, version)
        with self.store.connect() as db:
            self.discovery.batch_reminders(db, result["structuredAnalyses"], historical=version is not None)
        return result

    def timeline(self, at=None, compact=False):
        if type(compact) is not bool:
            raise UserError("时间线显示选项无效。")
        self._expire_trust()
        with self.config.lock:
            self.surfaces.expire_configs()
        analyses = self.supply_analyses.snapshot(at)
        with self.discovery.inbox_lock, self.store.connect() as db:
            result = timeline(db, at)
            self.discovery.batch_reminders(db, analyses, historical=at is not None)
            result["discovery"] = self.discovery.snapshot(
                db, result["messages"], historical=at is not None, model_ready=self._discovery_model_ready(db),
            )
        result["background"] = self.background.get()["items"]
        pending = self.tasks.pending_keys()
        result["surfaces"] = [
            self.surfaces.project(surface, pending) for surface in result["surfaces"]
        ]
        result["streams"] = self.chat.snapshots({
            m["id"] for m in result["messages"] if m["status"] == "发送中" and at is None
        })
        result["workbenches"] = self.workbenches.snapshot()
        result["structuredAnalyses"] = analyses
        if compact:
            result["messages"] = compact_timeline_messages(result["messages"], keep_latest=at is None)
        return result

    def _registered_table(self, id, version):
        from pathlib import PurePath
        from .table_preview import SUFFIXES

        if not self.resources.allowed(id, version):
            raise UserError("这份表格尚未关联到对话。")
        table = self.resources.metadata(id, version)
        if PurePath(table["name"]).suffix.lower() not in SUFFIXES or table["kind"] != "document":
            raise UserError("此资源不是可预览的 CSV 或 Excel 工作簿。")
        return table

    def open_workspace_content(self, text, target=None, kind="any", placement="temporary", assist=False):
        from .content_navigation import (KINDS, PLACEMENTS, URL, category, category_matches,
                                         http_url, known_targets, record, recorded_web_url, resource_view)

        if (not isinstance(text, str) or not 0 < len(text.strip()) <= 2048 or not isinstance(kind, str)
                or kind not in KINDS or not isinstance(placement, str) or placement not in PLACEMENTS):
            raise UserError("查看指令无效。")
        text = text.strip()
        if target is not None:
            if not isinstance(target, dict):
                raise UserError("打开目标无效。")
            if target.get("kind") == "web" and set(target) in ({"kind", "url"}, {"kind", "url", "source"}):
                url = http_url(target["url"])
                evidence = text
                remembered = None
                if "source" in target:
                    if type(target["source"]) is not int or target["source"] <= 0:
                        raise UserError("网页出处无效。")
                    with self.store.connect() as db:
                        row = db.execute(
                            "SELECT role,body,detail FROM message WHERE id=? AND status='完成' AND role IN ('用户','云仪')",
                            (target["source"],),
                        ).fetchone()
                    evidence = row["body"] if row else ""
                    remembered = recorded_web_url(row)
                if not url or (url != remembered and url not in [
                    m[0].rstrip(").]，。！？") for m in URL.finditer(evidence[:16000])
                ]):
                    raise UserError("只能打开指令或已保存对话中明确出现的链接。")
                selected = {"kind": "web", "url": url}
            elif target.get("kind") == "resource" and set(target) == {"kind", "id", "version"}:
                if not self.resources.allowed(target["id"], target["version"]):
                    raise UserError("该文件尚未关联到对话。")
                selected = resource_view(self.resources.metadata(target["id"], target["version"]))
            else:
                raise UserError("打开目标无效。")
            if not category_matches(kind, category(selected)):
                raise UserError("目标类型与指令不符。")
        else:
            from .content_navigation import select

            with self.store.connect() as db:
                candidates = known_targets(db, kind)
            if not candidates:
                return {"choices": [], "notice": "没有找到已有内容。可以输入链接，或从历史里选一个文件。"}
            if not assist:
                return {"choices": [{"target": view, "label": label, "source": source} for view, label, source, _created in candidates[:8]]}
            try:
                selected, placement = select(self.providers.answer_navigation, text, candidates, placement)
            except (UserError, ValueError, OSError):
                selected = None
            if not selected:
                return {"choices": [{"target": view, "label": label, "source": source} for view, label, source, _created in candidates[:8]]}
        with self.store.connect() as db:
            opened = record(db, text, selected)
        self.emit("timeline", {})
        return {"id": opened, "target": selected, "placement": placement}

    def plan_workspace_layout(self, text, placement):
        from .content_navigation import plan_layout

        return plan_layout(self.providers.answer_navigation, text, placement)

    def open_table_panel(self, id, block, text=None):
        from .components import current_detail
        from .panels import check_panel

        if type(id) is not int or type(block) is not int or block < 0:
            raise UserError("表格位置无效。")
        if text is not None and (not isinstance(text, str) or not 0 < len(text.strip()) <= 300):
            raise UserError("请输入有效的查看指令。")

        def contains_table(node):
            return node.get("type") == "table" or any(contains_table(child) for child in node.get("children", []))

        with self.store.connect() as db:
            row = db.execute("SELECT detail FROM message WHERE id=? AND role='云仪' AND status='完成'",
                             (id,)).fetchone()
            panels = current_detail(json.loads(row["detail"] or "{}")).get("components", []) if row else []
            if block >= len(panels) or not check_panel(panels[block]) or not contains_table(panels[block]["layout"]):
                raise UserError("找不到已保存的有效表格。")
            part = panels[block]
            if text is not None:
                message(db, "用户", text.strip(), detail={
                    "navigation": "table", "table_panel": {"id": id, "block": block, "title": part["title"]}})
        if text is not None:
            self.emit("timeline", {})
        return {"part": part}

    def preview_registered_table(self, id, version, sheet=0, months=0):
        from .table_preview import MAX_BYTES, preview

        table = self._registered_table(id, version)
        if table["size"] > MAX_BYTES:
            raise UserError("表格超过 8 MB 预览上限，可下载原文件。")
        return preview(table["name"], self.resources.read(id, version, length=MAX_BYTES), sheet, months)

    def resource_get(self, id, version=1, start=0, length=1024 * 1024):
        import base64

        chunk = 4 * 1024 * 1024
        if type(length) is not int or not 1 <= length <= chunk:
            raise UserError("单次资源读取须在 1 字节至 4 MB 之间。")
        if type(start) is not int or start < 0:
            raise UserError("资源读取位置无效。")
        if not self.resources.allowed(id, version):
            raise UserError("此资源尚未关联到对话消息。")
        metadata = self.resources.metadata(id, version)
        data = self.resources.read(id, version, start, length)
        return {
            "resource": {
                key: metadata[key]
                for key in ("id", "version", "kind", "name", "media_type", "size")
            },
            "content_base64": base64.b64encode(data).decode("ascii"),
        }

    def open_external(self, url):
        """只处理用户明确选择外开的普通链接；本地文件与脚本地址不外开。"""
        if not isinstance(url, str) or len(url) > 2048:
            raise UserError("链接无效。")
        from urllib.parse import urlsplit

        parts = urlsplit(url.strip())
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise UserError("只能打开 http 或 https 链接。")
        import webbrowser

        if not webbrowser.open(url.strip(), new=2):
            raise UserError("无法打开系统浏览器。")
        return {"opened": True}

    def settings(self):
        return {
            **self.providers.settings(),
            "config": self.config.snapshot(),
        }

    def _change_provider(self, change, **params):
        result = change(**params)
        self.discovery.changed()
        self.poll_wake.set()
        return result

    def _poll(self):
        while not self.stop.is_set():
            try:
                if self._expire_trust():
                    self.emit("timeline", {})
                self.background.tick()
                self.discovery.tick()
                self.discovery.ranking.tick()
            except Exception:
                logging.getLogger(__name__).exception("后台调度失败")
            self.poll_wake.wait(1)
            self.poll_wake.clear()

    def _compact_history(self):
        while not self.stop.is_set():
            self.cognition_wake.wait(60)
            self.cognition_wake.clear()
            if self.stop.is_set():
                return
            try:
                self._cognition_pass()
            except Exception as exc:
                logging.getLogger(__name__).warning("后台会话维护失败 (%s)", type(exc).__name__)

    def _cognition_pass(self):
        with self.store.connect() as db:
            scopes = db.execute(
                "SELECT item, MAX(id) AS last FROM message WHERE status='完成' GROUP BY item"
            ).fetchall()
        for row in scopes:
            if self.stop.is_set():
                return
            checkpoints.compact(self.store, self.providers, row["item"], row["last"] + 1,
                                stopping=self.stop)
        if not self.stop.is_set():
            if basic_memory.reconcile_capacity(self.store, self.providers):
                self.emit("timeline", {})
            memory_learning.learn(self.store, self.providers, self.emit, stopping=self.stop)

    def close(self):
        if getattr(self, "_closed", False):
            return
        self._closed = True
        self.stop.set()
        self.poll_wake.set()
        self.cognition_wake.set()
        self.cognition.join(timeout=1)
        self.workbenches.close()
        self.supply_analyses.close()
        self.discovery.close()
        self.background.close()
        self.runtime.close()
        self.tasks.close()
