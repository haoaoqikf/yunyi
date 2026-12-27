"""Test the actual APK reporting entry point with synthetic ZIPs."""
import importlib.util
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/android-apk-size.py"
spec = importlib.util.spec_from_file_location("apk_size", SCRIPT)
apk_size = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apk_size)


def elf64(*sections: str, machine: int = 183) -> bytes:
    """Minimal valid AArch64 ELF header and section name table."""
    names = b"\0.shstrtab\0"
    offsets = [0, 1]
    for name in sections:
        offsets.append(len(names))
        names += name.encode() + b"\0"
    shoff = 64
    names_offset = shoff + 64 * len(offsets)
    data = bytearray(names_offset + len(names))
    data[:6] = b"\x7fELF\x02\x01"
    struct.pack_into("<HH", data, 16, 3, machine)
    struct.pack_into("<Q", data, 40, shoff)
    struct.pack_into("<HHH", data, 58, 64, len(offsets), 1)
    struct.pack_into("<QQ", data, shoff + 64 + 24, names_offset, len(names))
    for index, offset in enumerate(offsets):
        struct.pack_into("<I", data, shoff + index * 64, offset)
    data[names_offset:] = names
    return bytes(data)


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


    def write_native_apk(self, data, extra=None):
        with zipfile.ZipFile(self.apk, "w") as archive:
            archive.writestr(apk_size.YUNYI_NATIVE, data)
            if extra:
                archive.writestr(*extra)

    def test_release_accepts_stripped_elf_and_keeps_dynamic_symbols(self):
        self.write_native_apk(elf64(".text", ".dynsym", ".dynstr"))
        apk_size.validate_release_native(self.apk)

    def test_release_rejects_debug_sections_and_static_symbol_table(self):
        for section in (".debug_info", ".zdebug_line", ".symtab", ".gnu_debugdata"):
            with self.subTest(section=section):
                self.write_native_apk(elf64(".text", section))
                with self.assertRaisesRegex(ValueError, "Release debug/symbol sections"):
                    apk_size.validate_release_native(self.apk)

    def test_release_rejects_other_abi_and_wrong_machine(self):
        self.write_native_apk(elf64(".text"), ("lib/x86_64/libother.so", elf64(".text")))
        with self.assertRaisesRegex(ValueError, "only ARM64"):
            apk_size.validate_release_native(self.apk)
        self.write_native_apk(elf64(".text", machine=62))
        with self.assertRaisesRegex(ValueError, "AArch64"):
            apk_size.validate_release_native(self.apk)

    def test_release_rejects_malformed_elf(self):
        self.write_native_apk(b"not an ELF")
        with self.assertRaisesRegex(ValueError, "ELF64"):
            apk_size.validate_release_native(self.apk)

    def test_signature_verifier_requires_successful_apksigner_exit(self):
        sdk = self.root / "sdk"
        jar = sdk / "build-tools/37.0.0/lib/apksigner.jar"
        jar.parent.mkdir(parents=True)
        jar.touch()
        with patch.dict("os.environ", {"ANDROID_HOME": str(sdk), "JAVA_HOME": str(self.root / "jdk")}), patch(
            "subprocess.run", return_value=subprocess.CompletedProcess([], 1, "", "DOES NOT VERIFY")
        ) as run:
            with self.assertRaisesRegex(ValueError, "DOES NOT VERIFY"):
                apk_size.verify_apk_signature(self.apk)
            self.assertIn(str(jar), run.call_args.args[0])



if __name__ == "__main__":
    unittest.main()
