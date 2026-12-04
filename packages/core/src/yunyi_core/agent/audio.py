"""Windows 默认播放端点的受限音量操作，不打开终端、不触碰文件。"""

import ctypes as c
import sys
from enum import Enum
from typing import Annotated
from uuid import UUID

from pydantic import Field

from ..errors import UserError


class AudioAction(str, Enum):
    STATUS = "status"
    UNMUTE = "unmute"
    MUTE = "mute"
    SET_VOLUME = "set_volume"


Volume = Annotated[int, Field(ge=0, le=100)]
_CLSID_ENUMERATOR = UUID("bcde0395-e52f-467c-8e3d-c4579291692e")
_IID_ENUMERATOR = UUID("a95664d2-9614-4f35-a746-de8db63617e6")
_IID_ENDPOINT_VOLUME = UUID("5cdf2c82-841e-4546-9722-0cf74078229a")


def _guid(uuid):
    return (c.c_ubyte * 16).from_buffer_copy(uuid.bytes_le)


def _method(interface, index, result, *types):
    table = c.cast(interface, c.POINTER(c.POINTER(c.c_void_p))).contents
    return c.WINFUNCTYPE(result, c.c_void_p, *types)(table[index])


def _check(status):
    if status < 0:
        raise UserError("Windows 无法操作默认播放设备。请检查播放设备或系统音频服务。")


def output_audio(action: AudioAction, volume: Volume | None = None):
    if sys.platform != "win32":
        raise UserError("当前环境不支持 Windows 音量控制。")
    if (action == AudioAction.SET_VOLUME) != (volume is not None):
        raise UserError("调整音量时请指定 0 到 100；取消静音不需要音量。")
    if volume is not None and not 0 <= volume <= 100:
        raise UserError("音量必须在 0 到 100 之间。")
    ole = c.windll.ole32
    ole.CoInitializeEx.argtypes = (c.c_void_p, c.c_uint32)
    ole.CoInitializeEx.restype = c.c_long
    ole.CoUninitialize.argtypes = ()
    ole.CoUninitialize.restype = None
    pointer = c.POINTER(c.c_void_p)
    ole.CoCreateInstance.argtypes = (c.c_void_p, c.c_void_p, c.c_uint32, c.c_void_p, pointer)
    ole.CoCreateInstance.restype = c.c_long
    _check(ole.CoInitializeEx(None, 0))
    enumerator, device, endpoint = c.c_void_p(), c.c_void_p(), c.c_void_p()
    try:
        # CLSCTX_INPROC_SERVER; eRender=0 / eMultimedia=1.
        _check(ole.CoCreateInstance(c.byref(_guid(_CLSID_ENUMERATOR)), None, 1,
                                    c.byref(_guid(_IID_ENUMERATOR)), c.byref(enumerator)))
        _check(_method(enumerator, 4, c.c_long, c.c_int, c.c_int, pointer)(enumerator, 0, 1, c.byref(device)))
        _check(_method(device, 3, c.c_long, c.c_void_p, c.c_uint32, c.c_void_p, pointer)(
            device, c.byref(_guid(_IID_ENDPOINT_VOLUME)), 23, None, c.byref(endpoint),
        ))
        current, muted = c.c_float(), c.c_int()
        get_volume = _method(endpoint, 9, c.c_long, c.POINTER(c.c_float))
        get_mute = _method(endpoint, 15, c.c_long, c.POINTER(c.c_int))
        set_volume = _method(endpoint, 7, c.c_long, c.c_float, c.c_void_p)
        set_mute = _method(endpoint, 14, c.c_long, c.c_int, c.c_void_p)
        if action == AudioAction.UNMUTE:
            _check(get_volume(endpoint, c.byref(current)))
            if current.value == 0:
                # “打开声音”在音量为零时给出一个低音量；非零时不改变原设定。
                _check(set_volume(endpoint, 0.15, None))
            _check(set_mute(endpoint, False, None))
        elif action == AudioAction.MUTE:
            _check(set_mute(endpoint, True, None))
        elif action == AudioAction.SET_VOLUME:
            _check(set_volume(endpoint, volume / 100, None))
        _check(get_volume(endpoint, c.byref(current)))
        _check(get_mute(endpoint, c.byref(muted)))
        return {"默认播放设备": {"音量": round(100 * current.value), "已静音": bool(muted.value)}}
    finally:
        for interface in (endpoint, device, enumerator):
            if interface:
                _method(interface, 2, c.c_ulong)(interface)
        ole.CoUninitialize()
