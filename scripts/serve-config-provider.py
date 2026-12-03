"""桌面验收用的本地假供应商：驱动工作目录配置流程。

按脚本依次返回：请求本地工作目录，随后返回一句说明。
其余请求返回普通文字。地址写入指定数据目录的供应商设置。

用法：
    python scripts/serve-config-provider.py --data-dir <目录>
"""

import argparse
import sys
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "packages/core/src"))
sys.path.insert(0, str(root / "packages/core/tests"))

from fixtures.fake_provider import FakeProvider  # noqa: E402
from yunyi_core.service import Service  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--data-dir", required=True)
args = parser.parse_args()

steps = [
    {"kind": "tool", "name": "request_config", "args": {"item": "local_workspace"}},
    {"kind": "text", "text": "请把要授权的目录填在下面的输入框里。"},
]

provider = FakeProvider("openai", steps)

with provider:
    data = Path(args.data_dir)
    data.mkdir(parents=True, exist_ok=True)
    service = Service(data, lambda *_: None, defer_polling=True)
    try:
        saved = service.providers.save(
            {
                "name": "验收假供应商",
                "api": "openai",
                "base_url": provider.base_url,
                "models": [{"id": "fake"}],
            },
            key="fake-key",
        )
        service.providers.select(saved["id"], "fake")
    finally:
        service.close()
    print(f"ready {provider.base_url}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass
