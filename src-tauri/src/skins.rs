use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SkinManifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub version: String,
    #[serde(default = "default_pet_size", rename = "petSize")]
    pub pet_size: u32,
    pub assets: HashMap<String, String>,
    #[serde(default)]
    pub sounds: HashMap<String, String>,
}

fn default_pet_size() -> u32 {
    176
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct InstalledSkin {
    pub id: String,
    pub name: String,
    pub base_dir: String, // empty string for built-in default
    pub manifest: SkinManifest,
}

fn skins_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取数据目录: {e}"))?
        .join("skins");
    fs::create_dir_all(&dir).map_err(|e| format!("创建皮肤目录失败: {e}"))?;
    Ok(dir)
}

#[tauri::command]
pub fn list_installed_skins(app: AppHandle) -> Result<Vec<InstalledSkin>, String> {
    let root = skins_root(&app)?;
    let mut out = Vec::new();

    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let manifest_path = p.join("skin.json");
            if let Ok(txt) = fs::read_to_string(&manifest_path) {
                if let Ok(manifest) = serde_json::from_str::<SkinManifest>(&txt) {
                    out.push(InstalledSkin {
                        id: manifest.id.clone(),
                        name: manifest.name.clone(),
                        base_dir: p.to_string_lossy().to_string(),
                        manifest,
                    });
                }
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn import_skin_zip(app: AppHandle, zip_path: String) -> Result<InstalledSkin, String> {
    let src_file = fs::File::open(&zip_path).map_err(|e| format!("无法打开皮肤包: {e}"))?;
    let mut archive = zip::ZipArchive::new(src_file).map_err(|e| format!("无效的 ZIP 皮肤包: {e}"))?;

    let root = skins_root(&app)?;
    let temp_id = format!(
        "skin_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );
    let target_dir = root.join(&temp_id);
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建目标目录失败: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let enclosed = match entry.enclosed_name() {
            Some(p) => p.to_path_buf(),
            None => continue,
        };
        let out_path = target_dir.join(&enclosed);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut outfile = fs::File::create(&out_path).map_err(|e| e.to_string())?;
            io::copy(&mut entry, &mut outfile).map_err(|e| e.to_string())?;
        }
    }

    // Locate skin.json (root or single nested subfolder)
    let skin_dir = find_skin_root(&target_dir)
        .ok_or_else(|| "皮肤包中未找到 skin.json 配置文件".to_string())?;
    let txt = fs::read_to_string(skin_dir.join("skin.json"))
        .map_err(|e| format!("读取 skin.json 失败: {e}"))?;
    let manifest: SkinManifest =
        serde_json::from_str(&txt).map_err(|e| format!("skin.json 格式有误: {e}"))?;

    Ok(InstalledSkin {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        base_dir: skin_dir.to_string_lossy().to_string(),
        manifest,
    })
}

fn find_skin_root(dir: &Path) -> Option<PathBuf> {
    if dir.join("skin.json").exists() {
        return Some(dir.to_path_buf());
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() && p.join("skin.json").exists() {
                return Some(p);
            }
        }
    }
    None
}
