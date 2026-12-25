use crate::startup::{preview_messages, StartupCache};
use serde_json::Value;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{path::BaseDirectory, AppHandle, Emitter, Manager, State};
use tokio::sync::oneshot;

type Pending = HashMap<String, oneshot::Sender<Value>>;

struct Process {
    child: Child,
    input: ChildStdin,
    pending: Arc<Mutex<Pending>>,
}

#[derive(Default)]
pub struct Bridge(Mutex<Option<Process>>);

pub fn data_directory(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let directory = match std::env::var_os("YUNYI_DATA_DIR") {
        Some(directory) => std::path::PathBuf::from(directory),
        None => app
            .path()
            .home_dir()
            .map_err(|_| "无法定位用户主目录")?
            .join(".yunyi"),
    };
    if !directory.is_absolute() {
        return Err("数据目录须为绝对路径".into());
    }
    Ok(directory)
}

impl Bridge {
    pub fn start(&self, app: &AppHandle) -> Result<(), String> {
        let mut slot = self.0.lock().unwrap();
        if let Some(proc) = slot.as_mut() {
            if proc
                .child
                .try_wait()
                .map_err(|_| "无法读取核心状态")?
                .is_none()
            {
                return Ok(());
            }
        }
        let exe = app
            .path()
            .resolve("core/yunyi-core.exe", BaseDirectory::Resource)
            .map_err(|_| "无法定位核心")?;
        let directory = data_directory(app)?;
        let mut child = Command::new(exe)
            .arg("--role")
            .arg("client")
            .arg("--data-dir")
            .arg(directory)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "无法启动云仪核心，请检查安装文件。")?;
        let output = child.stdout.take().unwrap();
        let input = child.stdin.take().unwrap();
        let pending = Arc::new(Mutex::new(Pending::new()));
        *slot = Some(Process {
            child,
            input,
            pending: pending.clone(),
        });
        let app = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                let Ok(value) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if value["version"] != 1 {
                    continue;
                }
                match value["kind"].as_str() {
                    Some("response") => {
                        if let Some(tx) = value["id"]
                            .as_str()
                            .and_then(|id| pending.lock().unwrap().remove(id))
                        {
                            let _ = tx.send(value);
                        }
                    }
                    Some("event") => {
                        if value["name"] == "core-offline" {
                            let _ = app.emit("core-offline", ());
                            continue;
                        }
                        if value["name"] == "core-online" {
                            let _ = app.emit("core-online", ());
                            continue;
                        }
                        if value["name"] == "reminder" {
                            super::notify(&app, &value["data"]);
                        }
                        let _ = app.emit("core-event", value);
                    }
                    _ => {}
                }
            }
            pending.lock().unwrap().clear();
            // 旧进程读线程退出时，新连接可能已经建立。
            if app
                .state::<Bridge>()
                .0
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|p| Arc::ptr_eq(&p.pending, &pending))
            {
                let _ = app.emit("core-offline", ());
            }
        });
        Ok(())
    }

    pub fn stop(&self) {
        if let Some(mut process) = self.0.lock().unwrap().take() {
            drop(process.input);
            for _ in 0..30 {
                if matches!(process.child.try_wait(), Ok(Some(_))) {
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            }
            // 只停止桌面通信适配器，独立服务端与节点不属于界面生命周期。
            let _ = Command::new("taskkill.exe")
                .args(["/F", "/PID", &process.child.id().to_string()])
                .creation_flags(0x08000000)
                .output();
            let _ = process.child.wait();
        }
    }
}

#[tauri::command]
pub async fn core_request(
    app: AppHandle,
    bridge: State<'_, Bridge>,
    cache: State<'_, StartupCache>,
    request: Value,
) -> Result<Value, String> {
    let preview_sequence = (request["method"] == "timeline" && request["params"]["at"].is_null())
        .then(|| cache.next());
    let id = request["id"].as_str().ok_or("请求缺少标识")?.to_owned();
    let (tx, rx) = oneshot::channel();
    let pending = {
        let mut slot = bridge.0.lock().unwrap();
        let proc = slot.as_mut().ok_or("核心尚未连接")?;
        if proc.pending.lock().unwrap().contains_key(&id) {
            return Err("重复的请求标识".into());
        }
        proc.pending.lock().unwrap().insert(id.clone(), tx);
        if writeln!(proc.input, "{}", request)
            .and_then(|_| proc.input.flush())
            .is_err()
        {
            proc.pending.lock().unwrap().remove(&id);
            return Err("与核心的连接已断开".into());
        }
        proc.pending.clone()
    };
    // 正在持续产生数据的回答可能很长。供应商适配器负责读取超时，
    // 核心退出时读线程会清空 pending，立即唤醒此处。
    if matches!(request["method"].as_str(), Some("chat.send" | "chat.retry")) {
        return rx.await.map_err(|_| "与核心的连接已断开".to_owned());
    }
    let wait_seconds = match request["method"].as_str() {
        Some("provider.test" | "acp.probe") => 240,
        Some("acp.install") => 420,
        Some("status") => 60,
        _ => 120,
    };
    match tokio::time::timeout(Duration::from_secs(wait_seconds), rx).await {
        Ok(Ok(response)) => {
            if let Some((sequence, messages)) =
                preview_sequence.and_then(|sequence| Some((sequence, preview_messages(&response)?)))
            {
                let handle = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if let Ok(directory) = data_directory(&handle) {
                        handle
                            .state::<StartupCache>()
                            .save(&directory, sequence, messages);
                    }
                });
            }
            Ok(response)
        }
        _ => {
            pending.lock().unwrap().remove(&id);
            Err("核心未响应，请检查连接与原对话记录。".into())
        }
    }
}

#[tauri::command]
pub async fn reconnect(app: AppHandle, restart: Option<bool>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bridge = app.state::<Bridge>();
        if restart == Some(true) {
            bridge.stop();
        }
        bridge.start(&app)
    })
    .await
    .map_err(|_| "无法启动本地核心".to_owned())?
}
