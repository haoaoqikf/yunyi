#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod bridge;
mod startup;
mod titlebar;
mod web_preview;
use bridge::Bridge;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WebviewWindowBuilder, WindowEvent,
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
        .text1(data["text"].as_str().unwrap_or("后台任务有新结果"))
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

fn emergency_stop(app: &AppHandle) {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let response = bridge::core_request(
            app.clone(),
            app.state::<Bridge>(),
            app.state::<startup::StartupCache>(),
            json!({"version":1,"kind":"request","id":format!("tray-stop-{id}"),
                   "method":"trust.emergency_stop","params":{}}),
        )
        .await;
        let text = match response {
            Ok(reply) if reply["result"]["revoked"] == true => {
                let result = &reply["result"];
                let queued = result["queued_cancelled"].as_u64().unwrap_or_default();
                let requested = result["stop_requested"].as_u64().unwrap_or_default();
                let unknown = result["stop_unknown"].as_u64().unwrap_or_default();
                format!("权限已撤回，已取消 {queued} 项等待任务，{requested} 项已请求停止，{unknown} 项待核实。")
            }
            _ => "核心未确认撤权，请打开云仪检查连接与任务状态。".to_owned(),
        };
        if Toast::new(&app.config().identifier)
            .title("云仪紧急停止")
            .text1(&text)
            .show()
            .is_err()
        {
            show(&app);
        }
        let _ = app.emit(
            "core-event",
            json!({
                "version":1,"kind":"event","name":"notice","data":{"text":text}
            }),
        );
    });
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .manage(Bridge::default())
        .manage(startup::StartupCache::default())
        .setup(|app| {
            let window = &app.config().app.windows[0];
            let webview_dir = app
                .path()
                .local_data_dir()?
                .join(format!("{}.webview", app.config().identifier));
            let webview = WebviewWindowBuilder::from_config(app, window)?
                .data_directory(webview_dir)
                .build()?;

            // 宿主关闭浏览器默认菜单，也覆盖无法被应用 DOM 事件捕获的隔离预览 iframe。
            // WebView2 中已经嵌入的页面不会被读取或注入代码。
            #[cfg(windows)]
            webview.with_webview(|view| unsafe {
                let result = view
                    .controller()
                    .CoreWebView2()
                    .and_then(|core| core.Settings())
                    .and_then(|settings| settings.SetAreDefaultContextMenusEnabled(false));
                if let Err(error) = result {
                    eprintln!("无法关闭 WebView2 默认右键菜单：{error}");
                }
            })?;

            let open = MenuItem::with_id(app, "open", "打开云仪", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let stop = MenuItem::with_id(
                app,
                "emergency-stop",
                "紧急停止并撤回全部授权",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&open, &stop, &quit])?;
            TrayIconBuilder::new()
                .icon(Image::from_bytes(include_bytes!("../icons/tray.ico"))?)
                .tooltip(app.config().product_name.as_deref().unwrap_or("云仪"))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "emergency-stop" => emergency_stop(app),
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
            startup::startup_snapshot,
            titlebar::sync_titlebar,
            web_preview::web_preview
        ])
        .build(tauri::generate_context!())
        .expect("无法初始化桌面应用")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                app.state::<Bridge>().stop();
            }
        });
}
