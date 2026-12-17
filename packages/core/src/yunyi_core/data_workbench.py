"""可恢复的只读数据工作台；模型不生成数据、CSS 或执行权限。"""

import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Lock
from urllib.request import Request, urlopen

from .errors import UserError
from .storage import message

COUNTRIES = {"CHN": "中国", "JPN": "日本", "KOR": "韩国"}
METRICS = {"gdp": "NY.GDP.PCAP.KD", "gni": "NY.GNP.PCAP.KD"}
_MEASURE = r"国内生产总值|国民总收入|国民收入|(?<![A-Za-z])(?:GDP|GNI)(?![A-Za-z])"
_METRIC = rf"人均\s*(?:{_MEASURE})"
_NOT_LEVEL_WORKBENCH = re.compile(
    r"名义|当年|现价|人民币|购买力|PPP|报告|工作目录|网页|下载|文件"
    r"|同比|环比|增速|增长率|增幅|年化|(?<![A-Za-z])(?:YoY|QoQ|MoM|CAGR)(?![A-Za-z])",
    re.I,
)
_COUNTRY = "|".join(COUNTRIES.values())
_REMOVE = re.compile(rf"(?:把|将)?({_COUNTRY})(?:去掉|移除|删掉|排除)|(?:去掉|移除|排除)({_COUNTRY})")
_ADD = re.compile(rf"(?:把|将)?({_COUNTRY})(?:加上|加回来)|(?:加上|加入)({_COUNTRY})")
_SWITCH = re.compile(rf"(?:换成|改成|改为|切换到|切换为)\s*({_METRIC})", re.I)
_RANGE = re.compile(r"(?:看|改看|换成|改成|只看|改为)?\s*(\d{4})\s*年?\s*(?:到|至|—|–|-)\s*(\d{4})年?")
_START = re.compile(r"^(?:请\s*|帮我\s*|给我\s*)?(?:比较|对比|分析|研究|做一份对比)", re.I)


def _metric(raw):
    return "gni" if "国民" in raw or "gni" in raw.lower() else "gdp"


def _fetch(metric, country, year):
    url = (f"https://api.worldbank.org/v2/country/{country}/indicator/{METRICS[metric]}"
           f"?date=1960:{year}&format=json&per_page=100")
    with urlopen(Request(url, headers={"Accept": "application/json"}), timeout=8) as response:
        raw = response.read(512 * 1024 + 1)
    if len(raw) > 512 * 1024:
        raise ValueError("World Bank response exceeds bound")
    data = json.loads(raw)
    if not isinstance(data, list) or len(data) != 2 or not isinstance(data[1], list):
        raise ValueError("World Bank returned no series")
    points = {}
    for row in data[1]:
        if not isinstance(row, dict) or row.get("countryiso3code") != country:
            continue
        if row.get("indicator", {}).get("id") != METRICS[metric]:
            continue
        value, text_year = row.get("value"), row.get("date")
        if (type(value) in (int, float) and math.isfinite(value) and value >= 0
                and isinstance(text_year, str) and re.fullmatch(r"[0-9]{4}", text_year)
                and 1960 <= int(text_year) <= year):
            period = int(text_year)
            if period in points and points[period] != value:
                # Conflicting source rows cannot become valid cached data by
                # changing their order or rounding them to the same display.
                raise ValueError("World Bank returned conflicting observations")
            points[period] = value
    if not points:
        raise ValueError("World Bank series is empty")
    return [[y, round(v, 2)] for y, v in sorted(points.items())]


class DataWorkbenches:
    def __init__(self, store, emit):
        self.store, self.emit, self.fetch = store, emit, _fetch
        self.pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="yunyi-data")
        self.lock = Lock()
        self.jobs = {}
        self.closed = False
        with store.connect() as db:
            db.execute("UPDATE data_workbench SET version=version+1,phase='stopped',interrupted=1 WHERE phase='loading'")

    def close(self):
        with self.lock:
            self.closed = True
        self.pool.shutdown(wait=False, cancel_futures=True)

    @staticmethod
    def _project(row):
        return {"id": row["id"], "version": row["version"], "phase": "interrupted" if row["interrupted"] else row["phase"],
                **json.loads(row["selection"]), "series": json.loads(row["series"]),
                "failures": json.loads(row["failures"]),
                "objective": row["objective"] or ""}

    _WITH_OBJECTIVE = """SELECT bench.*, request.body AS objective
        FROM data_workbench AS bench
        LEFT JOIN message AS answer ON answer.id=bench.id
        LEFT JOIN message AS request ON request.id=answer.reply_to"""

    def snapshot(self):
        with self.store.connect() as db:
            return [self._project(row) for row in db.execute(
                self._WITH_OBJECTIVE + " ORDER BY bench.id DESC LIMIT 24"
            )]

    def get(self, id):
        with self.store.connect() as db:
            row = db.execute(self._WITH_OBJECTIVE + " WHERE bench.id=?", (id,)).fetchone()
            if row is None:
                raise UserError("没有找到这项分析。")
            return self._project(row)

    def _seed(self, db, id, selection):
        metric, year = selection["metric"], date.today().year
        rows = db.execute(
            """SELECT country,points FROM data_workbench_cache
               WHERE metric=? AND year=? AND fetched>=datetime('now','-1 day')""",
            (metric, year),
        )
        existing = {row["country"]: json.loads(row["points"]) for row in rows
                    if row["country"] in selection["countries"]}
        pending = [country for country in selection["countries"] if country not in existing]
        db.execute("UPDATE data_workbench SET series=?,failures='[]',phase=?,interrupted=0 WHERE id=?",
                   (json.dumps(existing), "loading" if pending else "complete", id))
        return [(metric, country, year) for country in pending]

    def _schedule(self, id, version, pending):
        # Share one bounded fetch when two selections need the same source.
        for key in pending:
            with self.lock:
                if self.closed:
                    return
                existing = self.jobs.get(key)
                if existing is not None:
                    existing[1].append((id, version))
                    continue
                targets = [(id, version)]
                future = self.pool.submit(self.fetch, *key)
                self.jobs[key] = future, targets
            future.add_done_callback(lambda done, key=key: self._finish(key, done))

    def _finish(self, key, future):
        try:
            points = future.result()
        except Exception:
            points = []
        metric, country, year = key
        # Hold the registry lock until cached data is committed so a new subscriber
        # either joins this fetch or sees its committed cache on the next update.
        with self.lock, self.store.connect() as db:
            _, targets = self.jobs.pop(key, (None, []))
            if self.closed or not targets:
                return
            db.execute("BEGIN IMMEDIATE")
            if points:
                db.execute(
                    """INSERT INTO data_workbench_cache(metric,country,year,points) VALUES (?,?,?,?)
                       ON CONFLICT(metric,country,year) DO UPDATE SET points=excluded.points,fetched=CURRENT_TIMESTAMP""",
                    (metric, country, year, json.dumps(points)),
                )
            changed = False
            for id, version in dict.fromkeys(targets):
                row = db.execute("SELECT * FROM data_workbench WHERE id=? AND version=? AND phase='loading'",
                                 (id, version)).fetchone()
                if row is None:
                    continue
                selected = json.loads(row["selection"])
                series, failures = json.loads(row["series"]), json.loads(row["failures"])
                if points:
                    series[country] = points
                elif country not in failures:
                    failures.append(country)
                done = len(series) + len(failures) == len(selected["countries"])
                phase = "loading" if not done else ("partial" if series else "failed") if failures else "complete"
                db.execute("UPDATE data_workbench SET series=?,failures=?,phase=? WHERE id=?",
                           (json.dumps(series), json.dumps(failures), phase, id))
                changed = True
        if changed:
            self.emit("timeline", {})

    def _selection(self, metric, countries, start, end):
        if (metric not in METRICS or not isinstance(countries, list) or not countries
                or any(type(c) is not str or c not in COUNTRIES for c in countries)
                or len(countries) != len(set(countries)) or type(start) is not int or type(end) is not int
                or not 1960 <= start <= end <= date.today().year):
            raise UserError("请选择至少一个国家，年份范围须从 1960 年起且首尾有效。")
        return {"metric": metric, "countries": countries, "start": start, "end": end}

    def update(self, id, version, metric=None, countries=None, start=None, end=None, action="set"):
        return self._update(id, version, metric, countries, start, end, action)

    def _update(self, id, version, metric=None, countries=None, start=None, end=None, action="set", text=None):
        if type(id) is not int or type(version) is not int or action not in ("set", "refresh", "stop"):
            raise UserError("工作台操作无效。")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(self._WITH_OBJECTIVE + " WHERE bench.id=?", (id,)).fetchone()
            if row is None:
                raise UserError("没有找到这项分析。")
            if row["version"] != version:
                return {"applied": False, "workbenches": [self._project(row)]}
            selection = json.loads(row["selection"])
            if action == "stop":
                if row["phase"] != "loading":
                    return {"applied": False, "workbenches": [self._project(row)]}
                db.execute("UPDATE data_workbench SET phase='stopped',interrupted=0,version=version+1 WHERE id=?", (id,))
                pending = []
            else:
                patch = self._selection(metric if metric is not None else selection["metric"],
                                        countries if countries is not None else selection["countries"],
                                        start if start is not None else selection["start"],
                                        end if end is not None else selection["end"])
                if action == "set" and patch == selection:
                    return {"applied": True, "workbenches": [self._project(row)]}
                db.execute("UPDATE data_workbench SET selection=?,version=version+1 WHERE id=?",
                           (json.dumps(patch), id))
                pending = self._seed(db, id, patch)
            mid = reply = None
            if text is not None:
                mid = message(db, "用户", text.strip())
                reply = message(db, "云仪", "已更新原来的数据分析。", reply_to=mid,
                                detail={"workbench": id})
            result = self._project(db.execute(self._WITH_OBJECTIVE + " WHERE bench.id=?", (id,)).fetchone())
        self.emit("timeline", {})
        self._schedule(id, result["version"], pending)
        return {"applied": True, "workbenches": [result], **(
            {"id": mid, "reply_id": reply, "workbench": id} if mid is not None else {}
        )}

    def from_chat(self, text, workbench_id, *, version=None):
        if not isinstance(text, str) or len(text) > 280 or re.search(r"[？?]", text):
            return None
        normalized = text.strip().rstrip("。！!")
        metric = re.search(_METRIC, normalized, re.I)
        all_countries = bool(re.search(r"中\s*日\s*韩", normalized))
        countries = [key for key, name in COUNTRIES.items() if all_countries or name in normalized]
        if _START.match(normalized) and metric and len(countries) >= 2:
            # This shortcut draws one level series per country. Preserve the
            # full request for the agent if it asks for a derived or second
            # measure, rather than returning only a level for the first one.
            measures = {_metric(match[0]) for match in re.finditer(_MEASURE, normalized, re.I)}
            if len(measures) != 1 or _NOT_LEVEL_WORKBENCH.search(normalized):
                return None
            end = date.today().year - 1
            period = _RANGE.search(normalized)
            span = re.search(r"(?:过去|最近|近)\s*(\d{1,2}|四十)\s*年", normalized)
            if period:
                start, end = map(int, period.groups())
            elif span:
                years = 40 if span[1] == "四十" else int(span[1])
                start = end - max(years, 1) + 1
            else:
                start = end - 39
            selection = self._selection(_metric(metric[0]), countries, start, end)
            with self.store.connect() as db:
                mid = message(db, "用户", text.strip())
                reply = message(db, "云仪", "已打开数据分析。统一使用 2015 年不变美元；各国数据到达后逐条显示。",
                                reply_to=mid)
                db.execute("UPDATE message SET detail=? WHERE id=?", (json.dumps({"workbench": reply}), reply))
                db.execute("INSERT INTO data_workbench(id,selection) VALUES (?,?)", (reply, json.dumps(selection)))
                pending = self._seed(db, reply, selection)
            self.emit("timeline", {})
            self._schedule(reply, 1, pending)
            return {"id": mid, "reply_id": reply, "workbench": reply}
        if type(workbench_id) is not int:
            return None
        current = self.get(workbench_id)
        patch = {"countries": current["countries"].copy()}
        for part in re.split(r"[,，；;]", normalized):
            part = part.strip()
            if match := _SWITCH.fullmatch(part):
                patch["metric"] = _metric(match[1])
            elif match := _RANGE.fullmatch(part):
                patch["start"], patch["end"] = map(int, match.groups())
            elif match := _REMOVE.fullmatch(part):
                name = match[1] or match[2]
                patch["countries"] = [key for key in patch["countries"] if COUNTRIES[key] != name]
            elif match := _ADD.fullmatch(part):
                name = match[1] or match[2]
                key = next(code for code, label in COUNTRIES.items() if label == name)
                if key not in patch["countries"]:
                    patch["countries"].append(key)
            else:
                return None
        if version is not None and (type(version) is not int or version != current["version"]):
            raise UserError("筛选刚刚改变，请重新查看工作台后重试这句话。")
        out = self._update(workbench_id, current["version"], **patch, text=text)
        if not out.get("applied"):
            raise UserError("筛选刚刚改变，请重试这句话。")
        if "id" not in out:
            with self.store.connect() as db:
                mid = message(db, "用户", text.strip())
                reply = message(db, "云仪", "这份分析已经使用这组设置。", reply_to=mid,
                                detail={"workbench": workbench_id})
            self.emit("timeline", {})
            return {"id": mid, "reply_id": reply, "workbench": workbench_id}
        return {k: out[k] for k in ("id", "reply_id", "workbench")}
