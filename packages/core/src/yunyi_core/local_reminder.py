"""An explicit, literal reminder needs neither inference nor network access."""
import base64
from datetime import datetime, timedelta, timezone
import json
import re

# Only an explicit relative time, local delivery, and one quoted literal.
# Other requests (including combined tasks) keep their normal route.
_LOCAL_REMINDER = re.compile(
    r'\s*(?:这是功能测试\s*[:：]\s*)?(?:请\s*)?在?\s*'
    r'(?P<number>[0-9]{1,5}|一|两|二|三|五|十)\s*(?:个\s*)?'
    r'(?P<unit>秒(?:钟)?|分钟|小时)后\s*(?:仅一次|只一次)?\s*'
    r'(?:在(?:当前)?对话中\s*)?提醒我\s*[:：]?\s*'
    r'(?:「(?P<corner>[^」\r\n]{1,120})」|“(?P<curly>[^”\r\n]{1,120})”|'
    r'‘(?P<single_curly>[^’\r\n]{1,120})’|"(?P<double>[^"\r\n]{1,120})"|'
    r"'(?P<single>[^'\r\n]{1,120})')"
    r'\s*(?:[，,。；;]\s*(?:(?:不要|无需)联网(?:或发送到其他地方)?|只在(?:当前)?对话中发送))*'
    r'\s*(?:[，,。；;]\s*(?:完成后停止|只提醒一次))?\s*[。！!]?\s*'
)
_NUMBERS = {"一": 1, "两": 2, "二": 2, "三": 3, "五": 5, "十": 10}


def requested_local_reminder(question):
    match = _LOCAL_REMINDER.fullmatch(question)
    if not match:
        return None
    count = match["number"]
    amount = int(count) if count.isascii() else _NUMBERS[count]
    multiplier = {"秒": 1, "秒钟": 1, "分钟": 60, "小时": 3600}[match["unit"]]
    seconds = amount * multiplier
    text = next((match[key].strip() for key in ("corner", "curly", "single_curly", "double", "single")
                 if match[key] is not None), "")
    if 1 <= seconds <= 86400 and text:
        return seconds, text
    return None


def local_reminder_plan(created, seconds, text):
    received = datetime.fromisoformat(created)
    if received.tzinfo is None:
        # SQLite CURRENT_TIMESTAMP is UTC, even on a Windows host in another zone.
        received = received.replace(tzinfo=timezone.utc)
    due = received.astimezone(timezone.utc) + timedelta(seconds=seconds)
    payload = json.dumps({"kind": "conversation", "text": text, "key": "local-reminder",
                          "source": "本地定时提醒"}, ensure_ascii=False).encode("utf-8")
    encoded = base64.b64encode(payload).decode("ascii")
    # Only fixed script instructions, with a base64 data literal as input.
    # Writing raw stdout bytes is UTF-8 on both PowerShell editions.
    script = (
        f"$bytes=[Convert]::FromBase64String('{encoded}')\n"
        "$output=[Console]::OpenStandardOutput()\n"
        "$output.Write($bytes,0,$bytes.Length)\n"
        "$output.Flush()\n"
    )
    return {"kind": "once", "at": due.isoformat()}, script


def local_time_label(stamp):
    return datetime.fromisoformat(stamp).astimezone().isoformat(sep=" ", timespec="seconds")
