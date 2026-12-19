"""Bounded web downloads and non-overwriting exports for first-party resources."""

import codecs
import ctypes
import http.client
import ipaddress
import mimetypes
import os
import re
import socket
import ssl
import sys
import tempfile
import time
from dataclasses import dataclass
from email.message import Message
from email.utils import collapse_rfc2231_value
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
from uuid import UUID

from .errors import UserError

MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024
_MAX_REDIRECTS = 4
_TIMEOUT = 20
DOWNLOAD_FOLDER = "云仪"
_RESERVED = re.compile(r"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])$", re.I)
_INVALID_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')
_MEDIA_TYPE = re.compile(r"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$")
_PUBLIC_ONLY = "下载仅支持可从公网访问的 http 或 https 地址。"


@dataclass(frozen=True)
class DownloadedFile:
    name: str
    data: bytes
    media_type: str


def safe_filename(value: str) -> str:
    """Accept a single portable filename, never an absolute or relative path."""
    if not isinstance(value, str):
        raise UserError("请提供有效的文件名，不要包含目录。")
    value = value.strip()
    if (not value or len(value.encode("utf-8")) > 180 or value.endswith(".")
            or _INVALID_NAME.search(value) or _RESERVED.fullmatch(value.split(".")[0].rstrip())):
        raise UserError("请提供有效的文件名，不要包含目录。")
    return value


def _public_ip(value: str) -> bool:
    ip = ipaddress.ip_address(value)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def _download_target(url: str):
    if (not isinstance(url, str) or len(url) > 8192
            or any(ord(char) <= 32 or ord(char) == 127 for char in url) or "\\" in url):
        raise UserError(_PUBLIC_ONLY)
    try:
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username is not None:
            raise ValueError
        if "%" in parsed.hostname:
            raise ValueError
        host = parsed.hostname.encode("idna").decode("ascii")
        standard = 443 if parsed.scheme == "https" else 80
        port = parsed.port if parsed.port is not None else standard
        if port != standard:
            raise ValueError
        addresses = [entry[4][0] for entry in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
        if not addresses or any(not _public_ip(address) for address in addresses):
            raise ValueError
    except (ValueError, OSError, UnicodeError) as exc:
        raise UserError(_PUBLIC_ONLY) from exc
    return parsed, host, port, addresses[0]


def _connection(scheme: str, host: str, port: int, address: str, timeout: float):
    # Pin the validated numeric peer; preserve the original host for HTTP and TLS.
    connection = (
        http.client.HTTPSConnection(host, port, timeout=timeout, context=ssl.create_default_context())
        if scheme == "https" else http.client.HTTPConnection(host, port, timeout=timeout)
    )
    connection._create_connection = lambda _target, wait, source: socket.create_connection(
        (address, port), wait, source
    )
    return connection


def _response_name(response, path: str, media_type: str):
    parsed = Message()
    disposition = response.getheader("Content-Disposition")
    if disposition:
        parsed["Content-Disposition"] = disposition
    names = [value for key, value in parsed.get_params(header="Content-Disposition", failobj=[])
             if key.casefold() == "filename"]
    # An encoded Unicode name is more specific than the plain compatibility
    # name. The email parser preserves both but get_filename picks the plain one.
    for value in [name for name in names if isinstance(name, tuple)]:
        try:
            codecs.lookup(value[0] or "us-ascii")
            return safe_filename(collapse_rfc2231_value(value, errors="strict", fallback_charset="us-ascii"))
        except (LookupError, UnicodeError, UserError):
            continue
    for value in [name for name in names if isinstance(name, str)] + [unquote(path.rsplit("/", 1)[-1])]:
        if value:
            try:
                return safe_filename(value)
            except (UserError, UnicodeError):
                continue
    suffix = mimetypes.guess_extension(media_type) or ""
    return "download" + suffix


def _receive(response, deadline: float) -> bytes:
    length = response.getheader("Content-Length")
    if length is not None:
        try:
            claimed = int(length)
        except ValueError as exc:
            raise UserError("服务器返回了无效的文件大小。") from exc
        if claimed < 0 or claimed > MAX_DOWNLOAD_BYTES:
            raise UserError("文件超过 20 MB 下载上限。")
    data = bytearray()
    while True:
        if time.monotonic() >= deadline:
            raise UserError("下载超时，请重试。")
        chunk = response.read1(min(65536, MAX_DOWNLOAD_BYTES + 1 - len(data)))
        if not chunk:
            if length is not None and claimed != len(data):
                raise UserError("文件未完整下载，请重试。")
            return bytes(data)
        data.extend(chunk)
        if len(data) > MAX_DOWNLOAD_BYTES:
            raise UserError("文件超过 20 MB 下载上限。")


def fetch_download(url: str, *, name: str | None = None) -> DownloadedFile:
    """Fetch uncredentialed public HTTP(S), with no automatic execution or export."""
    name = safe_filename(name) if name is not None else None
    deadline = time.monotonic() + _TIMEOUT
    for hop in range(_MAX_REDIRECTS + 1):
        parsed, host, port, address = _download_target(url)
        timeout = deadline - time.monotonic()
        if timeout <= 0:
            raise UserError("下载超时，请重试。")
        target = (parsed.path or "/") + ("?" + parsed.query if parsed.query else "")
        connection = _connection(parsed.scheme, host, port, address, timeout)
        try:
            connection.request("GET", target, headers={
                "Accept-Encoding": "identity", "User-Agent": "Yunyi/1.0",
            })
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                location = response.getheader("Location")
                if not location or hop == _MAX_REDIRECTS:
                    raise UserError("下载链接的重定向无效或过多。")
                new_url = urljoin(url, location)
                if parsed.scheme == "https" and urlsplit(new_url).scheme != "https":
                    raise UserError("下载链接尝试从 HTTPS 降级，已停止。")
                url = new_url
                continue
            if response.status != 200:
                raise UserError(f"服务器未返回文件（HTTP {response.status}）。")
            if (response.getheader("Content-Encoding") or "identity").lower() != "identity":
                raise UserError("服务器返回了不支持的文件传输编码。")
            media_type = (response.getheader("Content-Type") or "").split(";", 1)[0].strip().lower()
            if not _MEDIA_TYPE.fullmatch(media_type):
                media_type = "application/octet-stream"
            return DownloadedFile(name or _response_name(response, parsed.path, media_type),
                                  _receive(response, deadline), media_type)
        except (OSError, http.client.HTTPException, ValueError) as exc:
            raise UserError("下载失败，请检查链接或网络后重试。") from exc
        finally:
            connection.close()
    raise UserError("下载链接的重定向过多。")


def _windows_known_folder(folder_id, label) -> Path:
    from ctypes import wintypes

    class Guid(ctypes.Structure):
        _fields_ = [("data", ctypes.c_ubyte * 16)]

    folder = Guid.from_buffer_copy(UUID(folder_id).bytes_le)
    path = ctypes.c_wchar_p()
    get_path = ctypes.windll.shell32.SHGetKnownFolderPath
    get_path.argtypes = (
        ctypes.POINTER(Guid), wintypes.DWORD, wintypes.HANDLE, ctypes.POINTER(ctypes.c_wchar_p),
    )
    get_path.restype = ctypes.c_long
    ole = ctypes.windll.ole32
    free_path = ole.CoTaskMemFree
    free_path.argtypes = (ctypes.c_void_p,)
    free_path.restype = None
    ole.CoInitializeEx.argtypes = (ctypes.c_void_p, wintypes.DWORD)
    ole.CoInitializeEx.restype = ctypes.c_long
    ole.CoUninitialize.argtypes = ()
    ole.CoUninitialize.restype = None
    initialized = ole.CoInitializeEx(None, 0)
    # RPC_E_CHANGED_MODE 表示当前线程已由宿主用另一种单元模型初始化。
    changed_mode = 0x80010106
    unavailable = f"无法读取系统{label}，文件仍保存在云仪中。"
    if initialized < 0 and initialized & 0xffffffff != changed_mode:
        raise UserError(unavailable)
    try:
        if get_path(ctypes.byref(folder), 0x00004000, None, ctypes.byref(path)) != 0 or not path.value:
            raise UserError(unavailable)
        return Path(path.value)
    finally:
        if path:
            free_path(path)
        if initialized >= 0:
            ole.CoUninitialize()


def _windows_downloads() -> Path:
    return _windows_known_folder("374de290-123f-4565-9164-39c4925e467b", "下载目录")


def user_desktop() -> Path:
    return _windows_known_folder("b4bfcc3a-db2c-424c-b029-7fe99a87c641", "桌面") if sys.platform == "win32" else Path.home() / "Desktop"


def default_download_directory() -> Path:
    downloads = _windows_downloads() if sys.platform == "win32" else Path.home() / "Downloads"
    return downloads / DOWNLOAD_FOLDER


def export_file(data: bytes, name: str, *, directory: Path | None = None) -> Path:
    """Publish a file once, with a numbered suffix on collision.

    A custom directory is a trusted, already authorized destination selected by the
    caller, not a model tool argument. The caller retains the internal resource.
    """
    name = safe_filename(name)
    selected = Path(directory) if directory is not None else default_download_directory()
    if not selected.is_absolute():
        raise UserError("文件导出目录无效；文件仍保存在云仪中。")
    temp = None
    try:
        if directory is None:
            selected.mkdir(parents=True, exist_ok=True)
            if selected.is_symlink() or selected.is_junction():
                raise UserError("默认下载目录被重定向；文件仍保存在云仪中。")
        selected = selected.resolve(strict=True)
        if not selected.is_dir():
            raise OSError
        with tempfile.NamedTemporaryFile(dir=selected, prefix=".yunyi-", delete=False) as handle:
            temp = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        stem, suffix = os.path.splitext(name)
        for number in range(1000):
            target = selected / (name if number == 0 else f"{stem} ({number}){suffix}")
            try:
                if sys.platform == "win32":
                    # Windows rename is atomic and does not replace an existing file.
                    temp.rename(target)
                else:
                    # POSIX rename replaces existing files; link is atomic and exclusive.
                    os.link(temp, target)
                return target
            except FileExistsError:
                continue
        raise UserError("同名文件过多，文件仍保存在云仪中。")
    except OSError as exc:
        raise UserError("无法写入导出目录，文件仍保存在云仪中。") from exc
    finally:
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                pass
