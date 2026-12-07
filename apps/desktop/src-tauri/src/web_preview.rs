use serde_json::json;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, Rect, Url, Webview,
};

fn web_url_allowed(url: &Url) -> bool {
    if !matches!(url.scheme(), "https" | "http")
        || url.as_str().len() > 2048
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    // Do not let redirects navigate this remote view to an application/IPC origin.
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.');
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return false;
    }
    match host.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => !ip.is_loopback() && !ip.is_unspecified(),
        Ok(std::net::IpAddr::V6(ip)) => {
            !ip.is_loopback()
                && !ip.is_unspecified()
                && ip
                    .to_ipv4_mapped()
                    .is_none_or(|v4| !v4.is_loopback() && !v4.is_unspecified())
        }
        Err(_) => true,
    }
}

fn target(url: Option<String>) -> Result<Url, String> {
    url.and_then(|raw| Url::parse(&raw).ok())
        .filter(web_url_allowed)
        .ok_or_else(|| "这个地址不能在云仪内打开。".into())
}

fn report(app: &AppHandle, id: u64, phase: &str, url: Option<&str>, back: bool) {
    let _ = app.emit_to(
        EventTarget::webview("main"),
        "web-preview-navigation",
        json!({ "id": id, "phase": phase, "url": url, "back": back }),
    );
}

fn read_bounds(bounds: Option<[u32; 4]>) -> Result<Rect, String> {
    let [x, y, width, height] = bounds.ok_or("网页容器没有尺寸。")?;
    if x > 32768 || y > 32768 || !(1..=32768).contains(&width) || !(1..=32768).contains(&height) {
        return Err("网页容器尺寸无效。".into());
    }
    Ok(Rect {
        position: PhysicalPosition::new(x as i32, y as i32).into(),
        size: PhysicalSize::new(width, height).into(),
    })
}

#[tauri::command]
pub async fn web_preview(
    app: AppHandle,
    webview: Webview,
    id: u64,
    action: String,
    url: Option<String>,
    bounds: Option<[u32; 4]>,
) -> Result<(), String> {
    if webview.label() != "main" || id == 0 {
        return Err("此界面无权打开网页。".into());
    }
    let label = format!("external-web-{id}");
    let view = app.get_webview(&label);
    let result = match action.as_str() {
        "open" => {
            let rect = read_bounds(bounds)?;
            return create_view(&app, &webview, &label, id, target(url)?, rect).await;
        }
        "layout" => {
            let rect = read_bounds(bounds)?;
            let view = view.ok_or("网页已关闭。")?;
            view.set_bounds(rect).and_then(|_| view.show())
        }
        "hide" => view.map_or(Ok(()), |view| view.hide()),
        "close" => view.map_or(Ok(()), |view| view.close()),
        "reload" => view.ok_or("网页已关闭。")?.reload(),
        "retry" => view.ok_or("网页已关闭。")?.navigate(target(url)?),
        "back" => return go_back(view.ok_or("网页已关闭。")?).await,
        _ => return Err("未知的网页操作。".into()),
    };
    result.map_err(|error| error.to_string())
}

#[cfg(windows)]
async fn create_view(
    app: &AppHandle,
    main: &Webview,
    label: &str,
    id: u64,
    url: Url,
    rect: Rect,
) -> Result<(), String> {
    use tauri::{
        webview::{NewWindowResponse, PermissionResponse, WebviewBuilder},
        WebviewUrl,
    };
    if let Some(view) = app.get_webview(label) {
        view.close().map_err(|error| error.to_string())?;
    }
    // Bootstrap to an empty document. Do not load untrusted bytes until the
    // host messaging channel and host objects have been explicitly disabled.
    let nav = app.clone();
    let popup = app.clone();
    let download = app.clone();
    let profile = app
        .path()
        .local_data_dir()
        .map_err(|e| e.to_string())?
        .join(format!("{}.external-web", app.config().identifier));
    let builder = WebviewBuilder::new(
        label,
        WebviewUrl::External(Url::parse("about:blank").unwrap()),
    )
    .data_directory(profile)
    .incognito(true)
    .focused(false)
    .devtools(false)
    .disable_drag_drop_handler()
    .on_permission_request(|_, _| PermissionResponse::Deny)
    .on_navigation(move |dest| {
        let allowed = dest.as_str() == "about:blank" || web_url_allowed(dest);
        if !allowed {
            report(&nav, id, "blocked", None, false);
        }
        allowed
    })
    .on_new_window(move |_, _| {
        report(&popup, id, "blocked", None, false);
        NewWindowResponse::Deny
    })
    .on_download(move |_, _| {
        report(&download, id, "blocked", None, false);
        false
    });
    let view = main
        .window()
        .add_child(builder, rect.position, rect.size)
        .map_err(|error| error.to_string())?;
    let outcome = async {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let events = app.clone();
        view.with_webview(move |platform| {
            let result = (|| unsafe {
                let core = platform.controller().CoreWebView2()?;
                configure(core, events, id)
            })()
            .map_err(|error| error.to_string());
            let _ = tx.send(result);
        })
        .map_err(|error| error.to_string())?;
        rx.await
            .map_err(|_| "网页隔离设置没有完成。".to_owned())??;
        view.navigate(url).map_err(|error| error.to_string())
    }
    .await;
    if outcome.is_err() {
        let _ = view.close();
    }
    outcome
}

#[cfg(windows)]
unsafe fn configure(
    core: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    app: AppHandle,
    id: u64,
) -> windows_core::Result<()> {
    use std::{cell::Cell, rc::Rc};
    use webview2_com::{
        take_pwstr, LaunchingExternalUriSchemeEventHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_18, COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
        },
        NavigationCompletedEventHandler, NavigationStartingEventHandler, SourceChangedEventHandler,
    };
    use windows_core::Interface;
    let settings = core.Settings()?;
    settings.SetIsWebMessageEnabled(false)?;
    settings.SetAreHostObjectsAllowed(false)?;
    settings.SetAreDefaultContextMenusEnabled(false)?;
    settings.SetAreDefaultScriptDialogsEnabled(false)?;
    settings.SetIsBuiltInErrorPageEnabled(false)?;

    let external = app.clone();
    core.cast::<ICoreWebView2_18>()?
        .add_LaunchingExternalUriScheme(
            &LaunchingExternalUriSchemeEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    args.SetCancel(true)?;
                    report(&external, id, "blocked", None, false);
                }
                Ok(())
            })),
            &mut 0,
        )?;
    core.add_FrameNavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut raw = windows_core::PWSTR::null();
                args.Uri(&mut raw)?;
                let value = take_pwstr(raw);
                if value != "about:blank"
                    && !Url::parse(&value)
                        .ok()
                        .is_some_and(|url| web_url_allowed(&url))
                {
                    args.SetCancel(true)?;
                }
            }
            Ok(())
        })),
        &mut 0,
    )?;

    let request = Rc::new(Cell::new(None::<u64>));
    let started = request.clone();
    let events = app.clone();
    core.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut raw = windows_core::PWSTR::null();
                args.Uri(&mut raw)?;
                let value = take_pwstr(raw);
                if Url::parse(&value)
                    .ok()
                    .is_some_and(|url| web_url_allowed(&url))
                {
                    let mut navigation_id = 0;
                    args.NavigationId(&mut navigation_id)?;
                    started.set(Some(navigation_id));
                    report(&events, id, "loading", Some(&value), false);
                }
            }
            Ok(())
        })),
        &mut 0,
    )?;
    let address = app.clone();
    core.add_SourceChanged(
        &SourceChangedEventHandler::create(Box::new(move |sender, args| {
            if let (Some(sender), Some(args)) = (sender, args) {
                let mut new_document = windows_core::BOOL::default();
                args.IsNewDocument(&mut new_document)?;
                if !new_document.as_bool() {
                    let mut source = windows_core::PWSTR::null();
                    sender.Source(&mut source)?;
                    if let Some(url) = Url::parse(&take_pwstr(source)).ok().filter(web_url_allowed)
                    {
                        let mut back = windows_core::BOOL::default();
                        sender.CanGoBack(&mut back)?;
                        report(&address, id, "ready", Some(url.as_str()), back.as_bool());
                    }
                }
            }
            Ok(())
        })),
        &mut 0,
    )?;
    core.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
            if let (Some(sender), Some(args)) = (sender, args) {
                let mut navigation_id = 0;
                args.NavigationId(&mut navigation_id)?;
                if request.get() != Some(navigation_id) {
                    return Ok(());
                }
                let mut success = windows_core::BOOL::default();
                args.IsSuccess(&mut success)?;
                if !success.as_bool() {
                    let mut status = Default::default();
                    args.WebErrorStatus(&mut status)?;
                    if status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                        return Ok(());
                    }
                }
                let url = if success.as_bool() {
                    let mut source = windows_core::PWSTR::null();
                    sender.Source(&mut source)?;
                    Url::parse(&take_pwstr(source)).ok().filter(web_url_allowed)
                } else {
                    None
                };
                let mut back = windows_core::BOOL::default();
                sender.CanGoBack(&mut back)?;
                report(
                    &app,
                    id,
                    if success.as_bool() { "ready" } else { "failed" },
                    url.as_ref().map(Url::as_str),
                    back.as_bool(),
                );
            }
            Ok(())
        })),
        &mut 0,
    )?;
    Ok(())
}

#[cfg(windows)]
async fn go_back(view: Webview) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    view.with_webview(move |platform| {
        let result = (|| unsafe {
            let core = platform.controller().CoreWebView2()?;
            let mut back = windows_core::BOOL::default();
            core.CanGoBack(&mut back)?;
            if back.as_bool() {
                core.GoBack()?;
            }
            Ok::<_, windows_core::Error>(())
        })()
        .map_err(|error| error.to_string());
        let _ = tx.send(result);
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "无法返回上一页。".to_owned())?
}

#[cfg(not(windows))]
async fn create_view(
    _: &AppHandle,
    _: &Webview,
    _: &str,
    _: u64,
    _: Url,
    _: Rect,
) -> Result<(), String> {
    Err("内置网页目前仅支持 Windows 桌面版。".into())
}

#[cfg(not(windows))]
async fn go_back(_: Webview) -> Result<(), String> {
    Err("内置网页目前仅支持 Windows 桌面版。".into())
}
