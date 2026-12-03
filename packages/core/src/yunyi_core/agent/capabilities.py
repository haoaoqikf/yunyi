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
    "web": _CAN + r"(?:联网|联网搜索|上网搜索|搜索网页)",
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
    def availability(capability, configured, missing, *, background=False):
        if compact and not background:
            return "当前模型窗口的紧凑模式只提供历史检索工具，请切换到更大窗口的模型。"
        if not configured:
            return f"{missing}，首次执行时需要确认授权。"
        if capability not in granted:
            return "配置已就绪，执行前需要确认授权。"
        return "当前配置和授权已就绪。"

    return {
        "files": "支持读取、写入和编辑本地文件。" + availability(
            "files", workdir, "请先在对话中配置本地工作目录"
        ),
        "terminal": "支持使用 PowerShell 执行命令，包括查询本机硬件信息。" + availability(
            "terminal", workdir, "请先在对话中配置本地工作目录"
        ),
        "github": "支持持续跟进 GitHub PR，并在需要你处理时主动提醒。" + availability(
            "github", config["github_repo"] and config["github_token"],
            "请先配置 GitHub 仓库和只读凭据", background=True,
        ),
        "conversation": "可以帮你整理方案、分析数据、制作交互图表并记住长期偏好。",
        "delegation": "可以按需委托 Claude Code 处理专业任务。" + availability(
            "delegation", config["acp_adapter"], "请先配置 Claude Code 的 ACP 适配器"
        ),
        "web": "通用网页搜索尚未接入。",
    }


def render(snapshot, kind="overview"):
    if kind != "overview":
        return snapshot[kind]
    return "\n".join(f"- {description}" for description in snapshot.values())
