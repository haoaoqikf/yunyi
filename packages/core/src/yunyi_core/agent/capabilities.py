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
    def availability(capability, configured, missing, *, background=False):
        if compact and not background:
            return "紧凑模式，操作工具不可用"
        if not configured:
            return f"{missing}；待执行授权"
        if capability not in granted:
            return "需要确认授权"
        return "授权已就绪"

    return {
        "文件读取、写入、编辑": availability(
            "files", workdir, "需配置本地工作目录"
        ),
        "PowerShell 命令（含硬件查询）": availability(
            "terminal", workdir, "需配置本地工作目录"
        ),
        "GitHub PR 持续跟进与主动提醒": availability(
            "github", config["github_repo"] and config["github_token"],
            "需配置仓库和只读凭据", background=True,
        ),
        "方案整理、数据分析、交互展示与长期偏好": "已支持",
        "Claude Code 委托": availability(
            "delegation", config["acp_adapter"], "需配置 ACP 适配器"
        ),
        "公开网络搜索与网页读取": (
            "紧凑模式，切换到更大窗口的模型后可用" if compact
            else "已支持，实际结果取决于网络和目标网站"
        ),
    }
