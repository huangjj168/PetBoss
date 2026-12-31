use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DesktopFileItem {
    pub name: String,
    pub category: String, // "image" | "doc" | "archive" | "video" | "shortcut" | "other"
    pub protected: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DesktopScanResult {
    pub desktop_path: String,
    pub files: Vec<DesktopFileItem>,
    pub has_undo: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct MoveRecord {
    from: String,
    to: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct UndoLog {
    moves: Vec<MoveRecord>,
    created_dirs: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OrganizeResult {
    pub moved_count: usize,
    pub folder_count: usize,
}

fn classify_file(path: &Path) -> (&'static str, bool) {
    let fname_lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    if fname_lower == "desktop.ini" || fname_lower.starts_with("~$") {
        return ("shortcut", true);
    }

    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    match ext.as_str() {
        "lnk" | "url" | "appref-ms" => ("shortcut", true),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "heic" | "psd" => {
            ("image", false)
        }
        "doc" | "docx" | "pdf" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv"
        | "rtf" | "wps" => ("doc", false),
        "zip" | "rar" | "7z" | "tar" | "gz" | "exe" | "msi" | "iso" => ("archive", false),
        "mp4" | "mov" | "mkv" | "avi" | "webm" | "flv" | "mp3" | "wav" | "flac" | "m4a" => {
            ("video", false)
        }
        _ => ("other", false),
    }
}

fn category_folder_name(cat: &str) -> &'static str {
    match cat {
        "image" => "图片素材",
        "doc" => "办公文档",
        "archive" => "压缩与安装包",
        "video" => "视频与音频",
        _ => "其他文件",
    }
}

fn undo_log_path(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    fs::create_dir_all(&data_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    Ok(data_dir.join("undo_log.json"))
}

fn unique_dest_path(dest_dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dest_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(file_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for i in 1..1000 {
        let renamed = if ext.is_empty() {
            format!("{stem}_{i}")
        } else {
            format!("{stem}_{i}.{ext}")
        };
        let next = dest_dir.join(renamed);
        if !next.exists() {
            return next;
        }
    }
    candidate
}

#[tauri::command]
pub fn scan_desktop_files(app: AppHandle) -> Result<DesktopScanResult, String> {
    let desktop = dirs::desktop_dir().ok_or_else(|| "无法定位 Windows 桌面路径".to_string())?;
    let mut files = Vec::new();

    let entries = fs::read_dir(&desktop).map_err(|e| format!("读取桌面目录失败: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            continue;
        }
        let name = match path.file_name().and_then(|s| s.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        let (category, protected) = classify_file(&path);
        files.push(DesktopFileItem {
            name,
            category: category.to_string(),
            protected,
        });
    }

    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    let has_undo = undo_log_path(&app).map(|p| p.exists()).unwrap_or(false);

    Ok(DesktopScanResult {
        desktop_path: desktop.to_string_lossy().to_string(),
        files,
        has_undo,
    })
}

#[tauri::command]
pub fn organize_desktop_files(
    app: AppHandle,
    file_names: Vec<String>,
) -> Result<OrganizeResult, String> {
    let desktop = dirs::desktop_dir().ok_or_else(|| "无法定位 Windows 桌面路径".to_string())?;
    let mut moves = Vec::new();
    let mut created_dirs = Vec::new();
    let mut touched_folders = HashSet::new();

    for name in file_names {
        let src = desktop.join(&name);
        if !src.exists() || src.is_dir() {
            continue;
        }
        let (cat, protected) = classify_file(&src);
        if protected {
            continue;
        }
        let folder_name = category_folder_name(cat);
        let dest_dir = desktop.join(folder_name);
        if !dest_dir.exists() {
            fs::create_dir_all(&dest_dir).map_err(|e| format!("创建文件夹失败: {e}"))?;
            created_dirs.push(dest_dir.to_string_lossy().to_string());
        }
        let dest = unique_dest_path(&dest_dir, &name);
        if fs::rename(&src, &dest).is_ok() {
            touched_folders.insert(folder_name.to_string());
            moves.push(MoveRecord {
                from: src.to_string_lossy().to_string(),
                to: dest.to_string_lossy().to_string(),
            });
        }
    }

    if !moves.is_empty() {
        let log_path = undo_log_path(&app)?;
        let log = UndoLog {
            moves: moves.clone(),
            created_dirs,
        };
        let json = serde_json::to_string_pretty(&log).map_err(|e| e.to_string())?;
        fs::write(&log_path, json).map_err(|e| format!("写入撤销日志失败: {e}"))?;
    }

    Ok(OrganizeResult {
        moved_count: moves.len(),
        folder_count: touched_folders.len(),
    })
}

#[tauri::command]
pub fn undo_last_organize(app: AppHandle) -> Result<usize, String> {
    let log_path = undo_log_path(&app)?;
    if !log_path.exists() {
        return Ok(0);
    }
    let content = fs::read_to_string(&log_path).map_err(|e| format!("读取撤销日志失败: {e}"))?;
    let log: UndoLog = serde_json::from_str(&content).map_err(|e| format!("解析日志失败: {e}"))?;

    let mut restored = 0usize;
    for rec in log.moves.iter().rev() {
        let from = PathBuf::from(&rec.from);
        let to = PathBuf::from(&rec.to);
        if to.exists() && !from.exists() && fs::rename(&to, &from).is_ok() {
            restored += 1;
        }
    }

    // Remove newly created category folders if they are now empty
    for dir_str in log.created_dirs {
        let d = PathBuf::from(dir_str);
        if d.exists() && d.is_dir() {
            let _ = fs::remove_dir(&d);
        }
    }

    let _ = fs::remove_file(&log_path);
    Ok(restored)
}
