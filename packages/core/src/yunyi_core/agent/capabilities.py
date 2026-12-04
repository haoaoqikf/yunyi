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
