"""Test the actual APK reporting entry point with synthetic ZIPs."""
import importlib.util
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/android-apk-size.py"
spec = importlib.util.spec_from_file_location("apk_size", SCRIPT)
apk_size = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apk_size)


class ApkSizeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.apk = self.root / "app-universal-release.apk"
        with zipfile.ZipFile(self.apk, "w") as archive:
            archive.writestr("lib/arm64-v8a/libyunyi_android_lib.so", b"x" * 4000)
            archive.writestr("assets/index.js", b"abc" * 1000, compress_type=zipfile.ZIP_DEFLATED)
            archive.writestr("classes2.dex", b"x" * 100)
            archive.writestr("resources.arsc", b"x" * 80)

    def test_packed_bytes_and_overhead(self):
        info = apk_size.inspect_apk(self.apk)
        self.assertEqual(info["bytes"], self.apk.stat().st_size)
        self.assertEqual(info["groups"]["Native libraries"], 4000)
        self.assertLess(info["groups"]["Assets / frontend"], 3000)
        self.assertEqual(info["groups"]["DEX / Java-Kotlin"], 100)
        self.assertEqual(info["groups"]["Android resources"], 80)
        self.assertEqual(info["abis"], ["arm64-v8a"])
        self.assertEqual(sum(info["groups"].values()) + info["overhead"], info["bytes"])

    def test_variant_discovery_excludes_unsigned_and_debug(self):
        output = self.root / "outputs"
        release = output / "universal/release"
        debug = output / "universal/debug"
        release.mkdir(parents=True)
        debug.mkdir(parents=True)
        signed = release / self.apk.name
        signed.touch()
        (release / "app-universal-release-unsigned.apk").touch()
        (debug / "app-universal-debug.apk").touch()
        self.assertEqual(apk_size.find_apks("release", output), [signed])

    def test_cli_compare_and_hard_budget(self):
        command = [sys.executable, str(SCRIPT), str(self.apk), "--baseline", str(self.apk)]
        result = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertIn("Change from baseline: +0.00 MiB", result.stdout)
        result = subprocess.run(command + ["--max-mib", "0.001"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("hard limit", result.stderr)


if __name__ == "__main__":
    unittest.main()
