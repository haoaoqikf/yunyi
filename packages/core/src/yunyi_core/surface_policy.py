"""承载空间的确定性策略。

「放在哪里」由核心按操作后果决定，不由模型或界面决定：模型可控的数据若能要求弹窗，
弹窗就会变成打断用户的开关。凭据输入与不可逆操作需要独立注意力，其余就地呈现。
"""

from pathlib import Path

INLINE, MODAL = "inline", "modal"

# 不可逆或无法预览后果的操作：先独占注意力，再决定。
MODAL_TOOLS = {"move_to_trash", "start_command", "run_command"}
# 写入类默认就地确认；覆盖已有文件时升级为弹窗，因为可能丢失内容。
WRITE_TOOLS = {"write_file", "edit_file"}


def _overwrites(workdir, path):
    if not workdir or not isinstance(path, str) or not path:
        return False
    try:
        return (Path(workdir) / path).is_file()
    except OSError:
        return False


def approval(tool_name, args, workdir):
    if tool_name in MODAL_TOOLS:
        return MODAL
    if tool_name in WRITE_TOOLS and _overwrites(workdir, (args or {}).get("path")):
        return MODAL
    return INLINE


def config(form_type):
    return MODAL if form_type == "secret" else INLINE
