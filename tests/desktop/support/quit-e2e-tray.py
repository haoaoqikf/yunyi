"""通过 Windows 托盘退出专用的云仪测试窗口。"""

import sys
import time
import ctypes
import json
from ctypes import wintypes

from pywinauto import Desktop


class NotifyIconIdentifier(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD),
        ("window", wintypes.HWND),
        ("id", wintypes.UINT),
        ("guid", ctypes.c_ubyte * 16),
    ]


def tray_window(pid):
    windows = Desktop(backend="win32").windows(
        process=pid, class_name="tray_icon_app", visible_only=False
    )
    return windows[0].handle if len(windows) == 1 else None


def live_icon_center(pid):
    hwnd = tray_window(pid)
    if hwnd is None:
        return None
    identifier = NotifyIconIdentifier()
    identifier.size = ctypes.sizeof(identifier)
    identifier.window = hwnd
    for number in range(8):
        identifier.id = number
        rect = wintypes.RECT()
        if ctypes.windll.shell32.Shell_NotifyIconGetRect(ctypes.byref(identifier), ctypes.byref(rect)) == 0:
            return (rect.left + rect.right) // 2, (rect.top + rect.bottom) // 2
    return None


def tray_icon(title: str, pid: int):
    desktop = Desktop(backend="uia")
    tray = desktop.window(class_name="Shell_TrayWnd")
    containers = ("Shell_TrayWnd", "TopLevelWindowForOverflowXamlIsland")

    def icons():
        for class_name in containers:
            matches = [
                icon
                for window in desktop.windows(class_name=class_name)
                for icon in window.descendants(title=title)
                if icon.is_visible()
            ]
            if matches:
                return matches
        return []

    matches = icons()
    if not matches:
        overflow = next(
            (
                button
                for button in tray.descendants(control_type="Button")
                if button.element_info.automation_id == "Chevron"
                or any(
                    word in button.window_text().lower()
                    for word in ("隐藏", "溢出", "hidden", "overflow")
                )
            ),
            None,
        )
        if overflow is not None:
            overflow.invoke()
            for _ in range(20):
                matches = icons()
                if matches:
                    break
                time.sleep(0.1)
    if len(matches) > 1:
        # Explorer 有时保留已退出实例的图标。用本测试进程的实际通知图标定位。
        center = live_icon_center(pid)
        if center:
            x, y = center
            matches = [icon for icon in matches
                       if (bounds := icon.rectangle()).left <= x < bounds.right
                       and bounds.top <= y < bounds.bottom]
    if len(matches) != 1:
        raise RuntimeError(f"测试托盘图标应恰好有一个，实际找到 {len(matches)} 个")
    return matches[0]


def quit_from_tray(title: str, pid: int) -> None:
    desktop = Desktop(backend="uia")
    tray_icon(title, pid).right_click_input()
    native = Desktop(backend="win32")
    for _ in range(50):
        menus = native.windows(process=pid, class_name="#32768")
        if len(menus) == 1:
            menu = desktop.window(handle=menus[0].handle)
            quit_item = menu.child_window(title="退出", control_type="MenuItem")
            quit_item.wait("visible enabled", timeout=5).click_input()
            return
        time.sleep(0.1)
    raise RuntimeError("未找到测试进程打开的托盘菜单")


def wait_visible(hwnd, visible):
    deadline = time.perf_counter() + 7
    while bool(ctypes.windll.user32.IsWindowVisible(hwnd)) != visible:
        if time.perf_counter() >= deadline:
            raise RuntimeError("等待测试窗口显示状态超时")
        time.sleep(0.01)


def benchmark_reopen(title, pid, count):
    window = Desktop(backend="win32").window(process=pid, title=title, class_name="Tauri Window")
    hwnd = window.handle
    tray = tray_window(pid)
    if tray is None:
        raise RuntimeError("未找到测试进程的托盘回调窗口")
    samples = []
    for _ in range(count):
        ctypes.windll.user32.PostMessageW(hwnd, 0x0010, 0, 0)
        wait_visible(hwnd, False)
        start = time.perf_counter()
        # tray-icon 0.27 的 Windows 回调，与资源管理器发送的左键释放通知一致。
        if not ctypes.windll.user32.PostMessageW(tray, 6002, 0, 0x0202):
            raise RuntimeError("未能发送测试托盘回调")
        wait_visible(hwnd, True)
        samples.append(round((time.perf_counter() - start) * 1000))
    print(json.dumps(samples))


def quit_process(title, pid):
    window = Desktop(backend="win32").window(
        process=pid, title=title, class_name="Tauri Window", visible_only=False
    )
    thread = ctypes.windll.user32.GetWindowThreadProcessId(window.handle, None)
    if not ctypes.windll.user32.PostThreadMessageW(thread, 0x0012, 0, 0):
        raise RuntimeError("未能退出测试实例")


if __name__ == "__main__":
    name, process_id, *operation = sys.argv[1:]
    pid = int(process_id)
    if name != "云仪 E2E":
        raise SystemExit("此脚本仅操作云仪 E2E 窗口")
    if operation[:1] == ["benchmark"]:
        benchmark_reopen(name, pid, int(operation[1]))
    elif operation == ["process"]:
        quit_process(name, pid)
    else:
        quit_from_tray(name, pid)
