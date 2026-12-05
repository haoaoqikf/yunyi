"""根据核心配置和运行条件生成面向用户的能力说明。"""

import re


_CAN = r"(?:(?:你|云仪)(?:现在)?)?(?:能否|能不能|可不可以|可以|能)(?:帮我)?"
_QUESTIONS = {
    "overview": (
        r"(?:你|云仪)(?:现在)?(?:(?:能|可以)(?:干|做|帮我做)(?:些)?(?:什么|哪些事情?)"
        r"|有(?:什么|哪些)(?:功能|能力))"
    ),
    "files": _CAN + r"(?:编辑|修改|读写|读取|写入|写)(?:本地)?文件",
    "terminal": (
        _CAN + r"(?:执行(?:终端)?命令|(?:用|使用|通过)(?:终端|PowerShell)"
        r"(?:查(?:看)?(?:(?:电脑|本机|我的电脑)?的?硬件信息)?)?)"
    ),
    "web": _CAN + r"(?:联网|联网搜索|上网搜索|搜索网页|读取网页|打开网页)",
}


def question_kind(text):
    question = text.strip().rstrip("。？！?!").removesuffix("吗")
    return next(
        (kind for kind, pattern in _QUESTIONS.items() if re.fullmatch(pattern, question, re.IGNORECASE)),
        None,
    )


def local_tools_available(workdir, compact):
    return bool(workdir) and not compact


def describe(config, granted, workdir, compact):
    def availability(capability, configured, missing):
        if compact:
            return "紧凑模式，操作工具不可用"
        if not configured:
            return f"{missing}；" + ("授权已就绪" if capability in granted else "需要确认授权")
        if capability not in granted:
            return "需要确认授权"
        return "授权已就绪"

    return {
        "文件读取（默认当前用户主目录）": availability("files", True, ""),
        "本机硬件与系统信息": availability("terminal", True, ""),
        "默认播放设备的音量与静音": availability("terminal", True, ""),
        "生成对话网页并在右侧预览": "无需配置本地工作目录" if not compact else "紧凑模式，操作工具不可用",
        "下载公开文件": availability("files", True, ""),
        "文件写入与编辑": availability(
            "files", workdir, "需配置本地工作目录"
        ),
        "通用 PowerShell 命令": availability(
            "terminal", workdir, "需配置本地工作目录"
        ),
        "定时任务、持续观察与会话投递": availability("background", True, ""),
        "方案整理、数据分析、交互展示与长期偏好": "已支持",
        "Claude Code 委托": availability(
            "delegation", config["acp_adapter"], "需配置 ACP 适配器"
        ),
        "公开网络搜索与网页读取": (
            "紧凑模式，切换到更大窗口的模型后可用" if compact
            else "已支持，实际结果取决于网络和目标网站"
        ),
    }


# 每项绑定到真实工具或已登记的业务操作。这里只描述能力，不存放用户兴趣和状态。
DISCOVERY_CAPABILITIES = {
    "computer-specs": (
        "查看这台电脑的实际状态", "你最近在聊硬件或资源占用，可直接查看本机数据。",
        "帮我查看这台电脑的状态，重点看当前物理内存占用。",
        r"(?:电脑|本机|硬件|CPU|显卡|内存占用|资源占用)", True,
    ),
    "observe": (
        "持续关注一个变化", "你最近在聊会变化的状态，可以让云仪代为观察。",
        "我想持续观察刚才说的变化，请先和我确认数据来源、提醒条件和频率。",
        r"(?:波动|趋势|阈值|内存|持续关注|后续进展|持续更新|观察)", True,
    ),
    "schedule": (
        "让云仪按时提醒", "你最近在安排重复发生的事，可以让云仪到时间提醒。",
        "我想给刚才这件事设置定时提醒，请先和我确认时间和频率。",
        r"(?:提醒|日程|周报|每日|每周|到时间|固定时间)", True,
    ),
    "web-artifact": (
        "把想法做成可操作的网页", "你最近在聊网页或交互，可以直接在对话里试用成品。",
        "把刚才讨论的方案做成一个可操作的网页，在对话里给我预览。",
        r"(?:网页|Web\b|交互|页面|原型|演示)", False,
    ),
    "text-artifact": (
        "把回答整理成对话文件", "你最近在聊文档或报告，可以把结论保存成可预览的文件。",
        "把刚才的内容整理成 Markdown 文件，在对话里给我预览。",
        r"(?:文档|笔记|报告|Markdown|CSV|表格)", False,
    ),
}


def use_capability(db, id):
    if id in DISCOVERY_CAPABILITIES:
        db.execute("INSERT OR IGNORE INTO capability_use(id) VALUES (?)", (id,))


def record_capability(store, id):
    with store.connect() as db:
        use_capability(db, id)


def background_capability(body):
    return "observe" if re.search(
        r"持续关注|持续观察|监测|监控|有变化|有更新|超过.{0,12}(?:提醒|通知)|异常.{0,12}(?:提醒|通知)", body or "",
    ) else "schedule"
