mod desktop_org;
mod skins;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Position, WindowEvent};

#[derive(Debug, Serialize, Clone)]
pub struct ScreenInfo {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

#[derive(Debug, Serialize, Clone)]
pub struct Point2D {
    pub x: f64,
    pub y: f64,
}

fn dispatch_js(app: &AppHandle, target_label: &str, action: &str, payload: serde_json::Value) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(target_label) {
        let msg = serde_json::json!({ "action": action, "payload": payload });
        let js = format!("window.__onPetCmd && window.__onPetCmd({});", msg);
        win.eval(&js).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_screen_info(app: AppHandle) -> ScreenInfo {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(Some(m)) = win.primary_monitor() {
            let scale = m.scale_factor();
            let pos = m.position();
            let size = m.size();
            return ScreenInfo {
                x: pos.x as f64 / scale,
                y: pos.y as f64 / scale,
                width: size.width as f64 / scale,
                height: size.height as f64 / scale,
                scale,
            };
        }
    }
    ScreenInfo {
        x: 0.0,
        y: 0.0,
        width: 1280.0,
        height: 720.0,
        scale: 1.0,
    }
}

#[tauri::command]
fn get_pet_pos(app: AppHandle) -> Point2D {
    if let Some(win) = app.get_webview_window("main") {
        let scale = win.scale_factor().unwrap_or(1.0);
        if let Ok(pos) = win.outer_position() {
            return Point2D {
                x: pos.x as f64 / scale,
                y: pos.y as f64 / scale,
            };
        }
    }
    Point2D { x: 40.0, y: 400.0 }
}

#[tauri::command]
fn move_pet_window(app: AppHandle, x: f64, y: f64) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let scale = win.scale_factor().unwrap_or(1.0);
        let px = (x * scale).round() as i32;
        let py = (y * scale).round() as i32;
        win.set_position(Position::Physical(PhysicalPosition::new(px, py)))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_settings_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn send_pet_command(app: AppHandle, action: String, payload: serde_json::Value) -> Result<(), String> {
    let target = if action == "kegel_completed" || action == "peek_state_changed" {
        "settings"
    } else {
        "main"
    };
    dispatch_js(&app, target, &action, payload)
}

#[tauri::command]
fn is_fullscreen_busy() -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::Shell::{
            SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
            QUNS_RUNNING_D3D_FULL_SCREEN,
        };
        let mut state: i32 = 0;
        if SHQueryUserNotificationState(&mut state) == 0 {
            return state == QUNS_BUSY
                || state == QUNS_RUNNING_D3D_FULL_SCREEN
                || state == QUNS_PRESENTATION_MODE;
        }
    }
    false
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_screen_info,
            get_pet_pos,
            move_pet_window,
            open_settings_window,
            send_pet_command,
            is_fullscreen_busy,
            desktop_org::scan_desktop_files,
            desktop_org::organize_desktop_files,
            desktop_org::undo_last_organize,
            skins::list_installed_skins,
            skins::import_skin_zip,
        ])
        .setup(|app| {
            // 1. Keep settings window alive when clicking X (hide to tray instead of quitting)
            if let Some(settings_win) = app.get_webview_window("settings") {
                let settings_clone = settings_win.clone();
                settings_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = settings_clone.hide();
                    }
                });
            }

            // 2. Position pet window cleanly near bottom-left of primary monitor on launch
            if let Some(main_win) = app.get_webview_window("main") {
                if let Ok(Some(m)) = main_win.primary_monitor() {
                    let scale = m.scale_factor();
                    let sw = m.size().width as f64 / scale;
                    let sh = m.size().height as f64 / scale;
                    let mx = m.position().x as f64 / scale;
                    let my = m.position().y as f64 / scale;
                    let px = ((mx + (sw * 0.15).max(40.0)) * scale).round() as i32;
                    let py = ((my + (sh - 348.0).max(40.0)) * scale).round() as i32;
                    let _ = main_win.set_position(Position::Physical(PhysicalPosition::new(px, py)));
                }
            }

            // 3. Build System Tray
            let open_settings =
                MenuItem::with_id(app, "open_settings", "打开控制面板", true, None::<&str>)?;
            let toggle_peek =
                MenuItem::with_id(app, "toggle_peek", "👀 贴边露眼 / 出来活动", true, None::<&str>)?;
            let start_kegel =
                MenuItem::with_id(app, "start_kegel", "开始一起做提肛", true, None::<&str>)?;
            let knock_now =
                MenuItem::with_id(app, "knock_now", "立刻敲屏提醒", true, None::<&str>)?;
            let quit_item =
                MenuItem::with_id(app, "quit", "退出监工小宠", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&open_settings, &toggle_peek, &start_kegel, &knock_now, &quit_item],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("监工小宠 PetBoss");
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_settings" => {
                        if let Some(w) = app.get_webview_window("settings") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "toggle_peek" => {
                        let _ = dispatch_js(app, "main", "toggle_peek", serde_json::json!({}));
                    }
                    "start_kegel" => {
                        let _ = dispatch_js(app, "main", "kegel", serde_json::json!({}));
                    }
                    "knock_now" => {
                        let _ = dispatch_js(app, "main", "knock", serde_json::json!({}));
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = tray.app_handle().get_webview_window("settings") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                })
                .build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running PetBoss");
}
