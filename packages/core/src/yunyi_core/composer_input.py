"""Check transport limits without shortening the user's instruction."""

from .errors import UserError
from .protocol import COMPOSER_LIMITS


def validate_text(text):
    if not isinstance(text, str) or not text.strip():
        raise UserError("请输入指令或问题。")
    try:
        size = len(text.encode("utf-8"))
    except UnicodeEncodeError:
        raise UserError("指令包含无效文字，未发送。") from None
    if size > COMPOSER_LIMITS["inputBytes"]:
        limit = COMPOSER_LIMITS["inputBytes"] // (1024 * 1024)
        raise UserError(f"指令原文超过 {limit} MB，未发送。请拆分后再试。")
