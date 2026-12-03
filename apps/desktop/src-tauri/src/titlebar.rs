use tauri::WebviewWindow;
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
};

fn colorref([red, green, blue]: [u8; 3]) -> u32 {
    u32::from_le_bytes([red, green, blue, 0])
}

#[tauri::command]
pub fn sync_titlebar(
    window: WebviewWindow,
    caption: [u8; 3],
    text: [u8; 3],
) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    for (attribute, color) in [
        (DWMWA_CAPTION_COLOR, colorref(caption)),
        (DWMWA_TEXT_COLOR, colorref(text)),
    ] {
        // DWM reads a COLORREF (0x00BBGGRR) of exactly four bytes.
        let result = unsafe {
            DwmSetWindowAttribute(
                hwnd.0 as _,
                attribute as u32,
                (&color as *const u32).cast(),
                std::mem::size_of_val(&color) as u32,
            )
        };
        if result < 0 {
            return Err(format!("Windows 拒绝更新标题栏颜色 ({result:#x})"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn encodes_windows_colorref() {
        assert_eq!(super::colorref([0xf5, 0xf6, 0xf7]), 0x00f7f6f5);
    }
}
