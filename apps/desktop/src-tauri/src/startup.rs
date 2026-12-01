use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::Read,
    os::windows::io::AsRawHandle,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::AppHandle;
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
};

const CACHE: &str = "startup-preview-v1.json";
const LIMIT: usize = 128 * 1024;

fn database_identity(dir: &Path) -> Option<Value> {
    let file = File::open(dir.join("yunyi.sqlite3")).ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // Windows 文件标识和创建时间会跨普通数据库写入保持稳定。
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return None;
    }
    Some(json!([
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
        info.ftCreationTime.dwHighDateTime,
        info.ftCreationTime.dwLowDateTime
    ]))
}

fn read(dir: &Path) -> Option<Value> {
    let mut payload = Vec::new();
    File::open(dir.join(CACHE))
        .ok()?
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut payload)
        .ok()?;
    if payload.len() > LIMIT {
        return None;
    }
    let data: Value = serde_json::from_slice(&payload).ok()?;
    let messages = data["messages"].as_array()?;
    if data["version"] != 1 || data["database"] != database_identity(dir)? || messages.len() > 8 {
        return None;
    }
    Some(data["messages"].clone())
}

#[tauri::command]
pub fn startup_snapshot(app: AppHandle) -> Option<Value> {
    read(&super::bridge::data_directory(&app).ok()?)
}

#[derive(Default)]
pub struct StartupCache {
    sequence: AtomicU64,
    last: Mutex<(u64, Vec<u8>)>,
}

impl StartupCache {
    pub fn next(&self) -> u64 {
        self.sequence.fetch_add(1, Ordering::Relaxed) + 1
    }

    pub fn save(&self, dir: &Path, sequence: u64, mut messages: Vec<Value>) {
        let mut last = self.last.lock().unwrap();
        if sequence <= last.0 {
            return;
        }
        last.0 = sequence;
        let Some(database) = database_identity(dir) else {
            return;
        };
        let data = loop {
            let Ok(bytes) = serde_json::to_vec(
                &json!({"version": 1, "database": database, "messages": messages}),
            ) else {
                return;
            };
            if bytes.len() <= LIMIT {
                break bytes;
            }
            messages.remove(0);
        };
        if data == last.1 && dir.join(CACHE).is_file() {
            return;
        }
        let temporary = dir.join(format!("{CACHE}.{}.tmp", std::process::id()));
        if fs::write(&temporary, &data).is_ok() && fs::rename(&temporary, dir.join(CACHE)).is_ok() {
            last.1 = data;
        } else {
            let _ = fs::remove_file(temporary);
        }
    }
}

pub fn preview_messages(response: &Value) -> Option<Vec<Value>> {
    let messages = response["result"]["messages"].as_array()?;
    let mut preview: Vec<_> = messages
        .iter()
        .rev()
        .filter(|message| message["status"] == "完成")
        .take(8)
        .map(|message| {
            let mut saved = message.clone();
            let mut detail = json!({});
            for field in ["classroom", "component", "components"] {
                if let Some(value) = message["detail"].get(field) {
                    detail[field] = value.clone();
                }
            }
            saved["detail"] = detail;
            let body = message["body"].as_str().unwrap_or_default();
            if let Some((offset, _)) = body.char_indices().nth(3200) {
                saved["body"] = json!(format!("{}…", &body[..offset]));
            }
            saved
        })
        .collect();
    preview.reverse();
    Some(preview)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_only_current_database_and_newest_snapshot() {
        let path = std::env::temp_dir().join(format!("yunyi-preview-test-{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        let db = path.join("yunyi.sqlite3");
        fs::write(&db, b"first").unwrap();
        let cache = StartupCache::default();
        cache.save(&path, 2, vec![json!({"id": 2})]);
        cache.save(&path, 1, vec![json!({"id": 1})]);
        assert_eq!(read(&path), Some(json!([{"id": 2}])));
        fs::rename(&db, path.join("old.sqlite3")).unwrap();
        fs::write(&db, b"second").unwrap();
        assert_eq!(read(&path), None);
        fs::write(path.join(CACHE), vec![0; LIMIT + 1]).unwrap();
        assert_eq!(read(&path), None);
        fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn limits_the_preview_to_eight_completed_messages_without_live_actions() {
        let history: Vec<_> = (1..=12)
            .map(|id| {
                json!({
                    "id": id,
                    "status": if id == 12 { "发送中" } else { "完成" },
                    "body": "字".repeat(3500),
                    "detail": {"permission": "not-cached"}
                })
            })
            .collect();
        let result = preview_messages(&json!({"result": {"messages": history}})).unwrap();
        assert_eq!(result.len(), 8);
        assert_eq!(result[0]["id"], 4);
        assert_eq!(result[7]["id"], 11);
        assert_eq!(result[7]["body"].as_str().unwrap().chars().count(), 3201);
        assert_eq!(result[7]["detail"], json!({}));
    }
}
