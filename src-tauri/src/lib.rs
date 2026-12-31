mod desktop_org;
mod skins;

use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct HitRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

struct HitRectsState(Arc<Mutex<Vec<HitRect>>>);

#[tauri::command]
fn update_hit_rects(rects: Vec<HitRect>, state: State<'_, HitRectsState>) {
    if let Ok(mut guard) = state.0.lock() {
        *guard = rects;
    }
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

#[cfg(target_os = "windows")]
fn get_cursor_pos() -> Option<(f64, f64)> {
    unsafe {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) != 0 {
            return Some((pt.x as f64, pt.y as f64));
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn get_cursor_pos() -> Option<(f64, f64)> {
    None
}

pub fn run() {
    let hit_rects = Arc::new(Mutex::new(Vec::<HitRect>::new()));
    let hit_rects_for_thread = hit_rects.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(HitRectsState(hit_rects))
        .invoke_handler(tauri::generate_handler![
            update_hit_rects,
            is_fullscreen_busy,
            desktop_org::scan_desktop_files,
            desktop_org::organize_desktop_files,
            desktop_org::undo_last_organize,
            skins::list_installed_skins,
            skins::import_skin_zip,
        ])
        .setup(move |app| {
            // 1. Build System Tray
            let open_settings = MenuItem::with_id(app, "open_settings", "打开设置面板", true, None::<&str>)?;
            let start_kegel = MenuItem::with_id(app, "start_kegel", "开始一起做提肛", true, None::<&str>)?;
            let preview_org = MenuItem::with_id(app, "preview_org", "预览整理桌面", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出监工小宠", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_settings, &start_kegel, &preview_org, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("监工小宠 PetBoss");
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_settings" => {
                        let _ = app.emit("tray-action", "open_settings");
                    }
                    "start_kegel" => {
                        let _ = app.emit("tray-action", "start_kegel");
                    }
                    "preview_org" => {
                        let _ = app.emit("tray-action", "preview_org");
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
                        let _ = tray.app_handle().emit("tray-action", "open_settings");
                    }
                })
                .build(app)?;

            // 2. Smart click-through polling loop on Windows (using inner_position + 6px pad)
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_ignore_cursor_events(true);
                let win_handle = main_win.clone();
                thread::spawn(move || {
                    let mut last_ignore = true;
                    loop {
                        thread::sleep(Duration::from_millis(30));
                        if let Some((cx, cy)) = get_cursor_pos() {
                            let scale = win_handle.scale_factor().unwrap_or(1.0);
                            let (wx, wy) = win_handle
                                .inner_position()
                                .or_else(|_| win_handle.outer_position())
                                .map(|p| (p.x as f64, p.y as f64))
                                .unwrap_or((0.0, 0.0));
                            let lx = (cx - wx) / scale;
                            let ly = (cy - wy) / scale;
                            let pad = 6.0;

                            let over_ui = hit_rects_for_thread
                                .lock()
                                .map(|rects| {
                                    rects.iter().any(|r| {
                                        lx >= r.x - pad
                                            && lx <= r.x + r.w + pad
                                            && ly >= r.y - pad
                                            && ly <= r.y + r.h + pad
                                    })
                                })
                                .unwrap_or(false);

                            let should_ignore = !over_ui;
                            if should_ignore != last_ignore {
                                let _ = win_handle.set_ignore_cursor_events(should_ignore);
                                last_ignore = should_ignore;
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running PetBoss");
}
