import base64

import pytest

from yunyi_core.composer_input import validate_text
from yunyi_core.conversation import Conversation
from yunyi_core.errors import UserError
from yunyi_core.protocol import COMPOSER_LIMITS


def test_long_prompt_and_transport_validation():
    validate_text("甲" * 12000 + "请保留结尾")
    limit = COMPOSER_LIMITS["inputBytes"]
    validate_text("甲" * (limit // 3) + "a" * (limit % 3))
    with pytest.raises(UserError, match="未发送"):
        validate_text("甲" * (limit // 3 + 1))
    with pytest.raises(UserError, match="请输入"):
        validate_text("  \n")


def test_new_image_uses_desktop_raw_byte_limit():
    limit = COMPOSER_LIMITS["imageBytes"]

    def decode(size):
        return Conversation._attachments([{
            "name": "fixture.png", "media_type": "image/png",
            "content_base64": base64.b64encode(b"x" * size).decode("ascii"),
        }])

    assert len(decode(limit)[0][1]) == limit
    with pytest.raises(UserError, match="最多 12 MB"):
        decode(limit + 1)
