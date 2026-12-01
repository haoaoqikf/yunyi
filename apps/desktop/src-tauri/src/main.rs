#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod bridge;
mod startup;
use bridge::Bridge;
use serde_json::Value;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WindowEvent,
};
use tauri_winrt_notification::Toast;

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn notify(app: &AppHandle, data: &Value) {
    let target = data.clone();
    let handle = app.clone();
    if Toast::new(&app.config().identifier)
        .title("云仪")
        .text1(data["text"].as_str().unwrap_or("PR 有新进展"))
        .on_activated(move |_| {
            show(&handle);
            let _ = handle.emit("open-reminder", &target);
            Ok(())
        })
        .show()
        .is_err()
    {
        let _ = app.emit(
            "core-event",
            serde_json::json!({"version":1,"kind":"event",
            "name":"notice","data":{"text":"Windows 通知未能显示，提醒已保存在对话中。"}}),
        );
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .manage(Bridge::default())
        .manage(startup::StartupCache::default())
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "打开云仪", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip(app.config().product_name.as_deref().unwrap_or("云仪"))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show(tray.app_handle())
                    }
                })
                .build(app)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = handle.state::<Bridge>().start(&handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            bridge::core_request,
            bridge::reconnect,
            startup::startup_snapshot
        ])
        .build(tauri::generate_context!())
        .expect("无法初始化桌面应用")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                app.state::<Bridge>().stop();
            }
        });
}
