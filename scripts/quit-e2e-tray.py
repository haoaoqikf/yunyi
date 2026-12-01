"""通过 Windows 托盘退出专用的云仪测试窗口。"""

import sys
import time

from pywinauto import Desktop


def quit_from_tray(title: str, pid: int) -> None:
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
            overflow.click_input()
            for _ in range(20):
                matches = icons()
                if matches:
                    break
                time.sleep(0.1)
    if len(matches) != 1:
        raise RuntimeError(f"测试托盘图标应恰好有一个，实际找到 {len(matches)} 个")

    matches[0].right_click_input()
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


if __name__ == "__main__":
    quit_from_tray(sys.argv[1], int(sys.argv[2]))
