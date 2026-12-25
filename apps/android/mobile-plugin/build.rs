const COMMANDS: &[&str] = &["pair", "connect", "rpc", "disconnect", "unpair", "saved", "open_link",
    "check_permissions", "request_permissions", "register_listener", "remove_listener"];
fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
