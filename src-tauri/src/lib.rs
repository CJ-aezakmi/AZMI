// src-tauri/src/lib.rs — AEZAKMI Pro v3.3.1

use tauri::Manager;
use tauri::Emitter;
use std::sync::Mutex;
use std::collections::HashMap;

/// Возвращает путь к %LOCALAPPDATA%/AEZAKMI Pro/ — основная рабочая директория
fn get_data_dir() -> Result<std::path::PathBuf, String> {
    let local = std::env::var("LOCALAPPDATA")
        .map_err(|_| "LOCALAPPDATA не найден".to_string())?;
    Ok(std::path::PathBuf::from(local).join("AEZAKMI Pro"))
}

/// Распаковывает bundled playwright-core.zip в AppData при первом запуске.
/// После распаковки: %LOCALAPPDATA%/AEZAKMI Pro/playwright/modules/playwright-core/
fn ensure_playwright_ready() -> Result<(), String> {
    let data_dir = get_data_dir()?;
    let modules_dir = data_dir.join("playwright").join("modules");
    let core_dir = modules_dir.join("playwright-core");
    let marker = core_dir.join("package.json");
    
    // Уже распаковано — ничего не делаем
    if marker.exists() {
        println!("[SETUP] ✓ playwright-core уже установлен: {}", core_dir.display());
        return Ok(());
    }
    
    // Ищем bundled playwright-core.zip
    let app_dir = get_app_dir()?;
    let zip_path = app_dir.join("playwright").join("playwright-core.zip");
    
    if !zip_path.exists() {
        // Dev mode: ищем в дереве проекта
        if let Ok(exe) = std::env::current_exe() {
            let mut dir = exe.as_path();
            for _ in 0..6 {
                if let Some(parent) = dir.parent() {
                    let dev_zip = parent.join("src-tauri").join("playwright").join("playwright-core.zip");
                    if dev_zip.exists() {
                        return extract_playwright_zip(&dev_zip, &modules_dir);
                    }
                    let dev_zip2 = parent.join("playwright").join("playwright-core.zip");
                    if dev_zip2.exists() {
                        return extract_playwright_zip(&dev_zip2, &modules_dir);
                    }
                    dir = parent;
                }
            }
        }
        return Err(format!("playwright-core.zip не найден: {}", zip_path.display()));
    }
    
    extract_playwright_zip(&zip_path, &modules_dir)
}

/// Распаковывает ZIP в целевую папку через PowerShell
fn extract_playwright_zip(zip_path: &std::path::Path, modules_dir: &std::path::Path) -> Result<(), String> {
    println!("[SETUP] Распаковка {} → {}", zip_path.display(), modules_dir.display());
    
    std::fs::create_dir_all(modules_dir)
        .map_err(|e| format!("Не удалось создать {}: {}", modules_dir.display(), e))?;
    
    let ps_script = format!(
        "Expand-Archive -Path '{}' -DestinationPath '{}' -Force",
        zip_path.display(),
        modules_dir.display()
    );
    
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .output()
        .map_err(|e| format!("Ошибка PowerShell: {}", e))?;
    
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Ошибка распаковки: {}", stderr.trim()));
    }
    
    // Проверяем результат
    let check = modules_dir.join("playwright-core").join("package.json");
    if check.exists() {
        println!("[SETUP] ✅ playwright-core распакован!");
        Ok(())
    } else {
        // Может быть распаковалось с вложенной папкой — проверяем
        let contents: Vec<String> = std::fs::read_dir(modules_dir).ok()
            .map(|e| e.filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect())
            .unwrap_or_default();
        Err(format!("playwright-core/package.json не найден после распаковки. Содержимое: {:?}", contents))
    }
}

/// Возвращает путь к modules/ в AppData (для NODE_PATH)
fn get_modules_dir() -> Result<std::path::PathBuf, String> {
    let data_dir = get_data_dir()?;
    Ok(data_dir.join("playwright").join("modules"))
}

// ============================================================================
// CAMOUFOX: установка и автообновление антидетект-браузера
// ============================================================================
//
// Раскладка в %LOCALAPPDATA%/AEZAKMI Pro/camoufox/:
//   version.json            — {"version": "159.0-beta.43", "exe": "159.0-beta.43/camoufox.exe"}
//   <version>/camoufox.exe  — каждая версия в своей папке, поэтому обновление
//                             можно качать, пока старая версия ещё запущена
//   downloads/              — временные zip
//
// Сборки до 3.4 клали camoufox.exe прямо в корень camoufox/ — это «legacy»-
// установка версии 135.0.1-beta.24, она распознаётся и заменяется при обновлении.

// В декабре 2026 проект переименован в Camoucat: репозиторий, архивы (camoucat-*.zip)
// и исполняемый файл (camoucat.exe). Id репозитория остался прежним.
const CAMOUFOX_REPO: &str = "daijro/camoucat";
/// Имена исполняемого файла браузера: новое и прежнее
const CAMOUFOX_EXE_NAMES: [&str; 2] = ["camoucat.exe", "camoufox.exe"];
/// Числовой id репозитория — переживает переименование/передачу репозитория
const CAMOUFOX_REPO_ID: u64 = 834082440;
/// Версия, которую ставили старые сборки приложения (без version.json)
const CAMOUFOX_LEGACY_VERSION: &str = "135.0.1-beta.24";
/// Если GitHub API недоступен, а браузер ещё не установлен — ставим эту
const CAMOUFOX_FALLBACK_VERSION: &str = "159.0-beta.48";
const CAMOUFOX_ASSET_SUFFIX: &str = "-win.x86_64.zip";
/// Примерный размер архива, если сервер не сообщил Content-Length
const CAMOUFOX_APPROX_SIZE: u64 = 1_330_000_000;

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
struct CamoufoxManifest {
    version: String,
    /// Путь к camoufox.exe относительно папки camoufox/
    exe: String,
    #[serde(default)]
    installed_at: u64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CamoufoxStatus {
    installed: bool,
    version: Option<String>,
    exe_path: Option<String>,
    /// Установка старого образца (exe в корне, без version.json)
    legacy: bool,
}

#[derive(Clone, Debug)]
struct CamoufoxRelease {
    version: String,
    download_url: String,
    size_mb: u64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CamoufoxUpdateInfo {
    installed_version: Option<String>,
    latest_version: String,
    update_available: bool,
    size_mb: u64,
}

fn get_camoufox_dir() -> Result<std::path::PathBuf, String> {
    let data_dir = get_data_dir()?;
    Ok(data_dir.join("camoufox"))
}

fn camoufox_manifest_path(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join("version.json")
}

fn read_camoufox_manifest(dir: &std::path::Path) -> Option<CamoufoxManifest> {
    let content = std::fs::read_to_string(camoufox_manifest_path(dir)).ok()?;
    serde_json::from_str(&content).ok()
}

/// Пишет version.json атомарно: сначала во временный файл, потом rename
fn write_camoufox_manifest(dir: &std::path::Path, manifest: &CamoufoxManifest) -> Result<(), String> {
    let path = camoufox_manifest_path(dir);
    let tmp = dir.join("version.json.tmp");
    let json = serde_json::to_string_pretty(manifest).map_err(|e| format!("JSON: {}", e))?;
    std::fs::write(&tmp, json).map_err(|e| format!("Не удалось записать {}: {}", tmp.display(), e))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Не удалось обновить {}: {}", path.display(), e))?;
    Ok(())
}

/// Ищет исполняемый файл браузера (camoucat.exe или camoufox.exe) рекурсивно
fn find_camoufox_exe(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if path.is_file() && CAMOUFOX_EXE_NAMES.contains(&name.as_str()) {
                return Some(path);
            }
            if path.is_dir() {
                if let Some(found) = find_camoufox_exe(&path) {
                    return Some(found);
                }
            }
        }
    }
    None
}

/// Что установлено сейчас. Порядок: version.json → legacy-exe в корне → поиск по подпапкам.
fn camoufox_status() -> CamoufoxStatus {
    let not_installed = CamoufoxStatus { installed: false, version: None, exe_path: None, legacy: false };
    let dir = match get_camoufox_dir() {
        Ok(d) => d,
        Err(_) => return not_installed,
    };

    if let Some(manifest) = read_camoufox_manifest(&dir) {
        let exe = dir.join(&manifest.exe);
        if exe.exists() {
            return CamoufoxStatus {
                installed: true,
                version: Some(manifest.version),
                exe_path: Some(exe.display().to_string()),
                legacy: false,
            };
        }
    }

    let legacy_exe = dir.join("camoufox.exe");
    if legacy_exe.exists() {
        return CamoufoxStatus {
            installed: true,
            version: Some(CAMOUFOX_LEGACY_VERSION.to_string()),
            exe_path: Some(legacy_exe.display().to_string()),
            legacy: true,
        };
    }

    if dir.exists() {
        if let Some(found) = find_camoufox_exe(&dir) {
            // Версия неизвестна — считаем устаревшей, обновление её заменит
            return CamoufoxStatus {
                installed: true,
                version: None,
                exe_path: Some(found.display().to_string()),
                legacy: true,
            };
        }
    }

    not_installed
}

/// "159.0-beta.43" → (159, 0, 0, 43); "158.0.1-beta.41" → (158, 0, 1, 41);
/// релиз без суффикса beta ("160.0") считается новее любой беты той же версии.
fn parse_camoufox_version(version: &str) -> (u32, u32, u32, u32) {
    let v = version.trim().trim_start_matches('v');
    let (core, beta) = match v.split_once("-beta.") {
        Some((core, beta)) => (core, beta.parse::<u32>().unwrap_or(0)),
        None => (v, u32::MAX),
    };
    let mut parts = core.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        beta,
    )
}

fn camoufox_version_newer(candidate: &str, installed: &str) -> bool {
    parse_camoufox_version(candidate) > parse_camoufox_version(installed)
}

/// Команда без мигающего окна консоли в релизной сборке
fn hidden_command(program: &str) -> std::process::Command {
    let cmd = std::process::Command::new(program);
    #[cfg(all(not(debug_assertions), target_os = "windows"))]
    let cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = cmd;
        c.creation_flags(0x08000000); // CREATE_NO_WINDOW
        c
    };
    cmd
}

/// Последний релиз Camoufox с GitHub (только непредварительные — так помечает сам автор)
async fn fetch_latest_camoufox_release() -> Result<CamoufoxRelease, String> {
    if let Some(mirrored) = fetch_camoufox_mirror(None).await {
        return Ok(mirrored);
    }
    let feeds = [
        format!("https://api.github.com/repositories/{}/releases/latest", CAMOUFOX_REPO_ID),
        format!("https://api.github.com/repos/{}/releases/latest", CAMOUFOX_REPO),
    ];

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let mut last_error = String::from("нет ответа");
    for url in &feeds {
        let response = match client
            .get(url)
            .header("User-Agent", "AEZAKMI-Pro")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                last_error = e.to_string();
                continue;
            }
        };
        if !response.status().is_success() {
            last_error = format!("HTTP {}", response.status());
            continue;
        }
        let text = match response.text().await {
            Ok(t) => t,
            Err(e) => {
                last_error = e.to_string();
                continue;
            }
        };
        let json: serde_json::Value = match serde_json::from_str(&text) {
            Ok(j) => j,
            Err(e) => {
                last_error = format!("неверный JSON: {}", e);
                continue;
            }
        };

        let tag = json.get("tag_name").and_then(|v| v.as_str()).unwrap_or("");
        let version = tag.trim_start_matches('v').to_string();
        if version.is_empty() {
            last_error = "в ответе нет tag_name".to_string();
            continue;
        }

        let asset = json
            .get("assets")
            .and_then(|a| a.as_array())
            .and_then(|assets| {
                assets.iter().find(|a| {
                    a.get("name").and_then(|n| n.as_str()).map(|n| n.ends_with(CAMOUFOX_ASSET_SUFFIX)).unwrap_or(false)
                })
            });

        let asset = match asset {
            Some(a) => a,
            None => {
                last_error = format!("в релизе v{} нет сборки для Windows x64", version);
                continue;
            }
        };

        let download_url = asset
            .get("browser_download_url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let size_mb = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0) / 1024 / 1024;

        return Ok(CamoufoxRelease { version, download_url, size_mb });
    }

    Err(format!("Не удалось получить список релизов Camoufox: {}", last_error))
}

/// Зеркало на сервере AEZAKMI: архив браузера раздаётся с aezakmi.app, потому что
/// GitHub из некоторых стран отдаёт файлы очень медленно. Если зеркало недоступно
/// или там другая версия — возвращает None, и дальше идём на GitHub.
async fn fetch_camoufox_mirror(wanted_version: Option<&str>) -> Option<CamoufoxRelease> {
    let url = format!("{}/api/public/mirror", aezakmi_api_base());
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .ok()?;
    let response = client.get(&url).header("User-Agent", "AEZAKMI-Pro").send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let json: serde_json::Value = serde_json::from_str(&response.text().await.ok()?).ok()?;
    let entry = json.get("mirror")?.get("camoucat")?;
    let version = entry.get("version")?.as_str()?.to_string();
    if let Some(wanted) = wanted_version {
        if wanted != version {
            return None;
        }
    }
    let download_url = entry.get("url")?.as_str()?.to_string();
    let size_mb = entry.get("size").and_then(|v| v.as_u64()).unwrap_or(0) / 1024 / 1024;
    println!("[CAMOUFOX] зеркало aezakmi.app: v{} ({} MB)", version, size_mb);
    Some(CamoufoxRelease { version, download_url, size_mb })
}

/// Релиз конкретной версии: ссылку на архив берём из GitHub API, потому что
/// имя архива менялось (camoufox-* → camoucat-*). Без сети — догадка по новому имени.
async fn fetch_camoufox_release_by_tag(version: &str) -> Result<CamoufoxRelease, String> {
    let feeds = [
        format!("https://api.github.com/repositories/{}/releases/tags/v{}", CAMOUFOX_REPO_ID, version),
        format!("https://api.github.com/repos/{}/releases/tags/v{}", CAMOUFOX_REPO, version),
    ];
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;
    let mut last_error = String::new();
    for url in feeds {
        let response = match client
            .get(&url)
            .header("User-Agent", "AEZAKMI-Pro")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_error = format!("HTTP {}", r.status().as_u16());
                continue;
            }
            Err(e) => {
                last_error = e.to_string();
                continue;
            }
        };
        let text = response.text().await.map_err(|e| e.to_string())?;
        let json: serde_json::Value = match serde_json::from_str(&text) {
            Ok(j) => j,
            Err(e) => {
                last_error = e.to_string();
                continue;
            }
        };
        let asset = json.get("assets").and_then(|a| a.as_array()).and_then(|assets| {
            assets
                .iter()
                .find(|a| a.get("name").and_then(|n| n.as_str()).map(|n| n.ends_with(CAMOUFOX_ASSET_SUFFIX)).unwrap_or(false))
        });
        if let Some(asset) = asset {
            let download_url = asset.get("browser_download_url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if !download_url.is_empty() {
                let size_mb = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0) / 1024 / 1024;
                return Ok(CamoufoxRelease { version: version.to_string(), download_url, size_mb });
            }
        }
        last_error = format!("в релизе v{} нет сборки для Windows x64", version);
    }
    Err(last_error)
}

fn camoufox_release_for_version(version: &str) -> CamoufoxRelease {
    CamoufoxRelease {
        version: version.to_string(),
        download_url: format!(
            "https://github.com/{}/releases/download/v{}/camoucat-{}{}",
            CAMOUFOX_REPO, version, version, CAMOUFOX_ASSET_SUFFIX
        ),
        size_mb: CAMOUFOX_APPROX_SIZE / 1024 / 1024,
    }
}

/// Распаковка zip: tar из состава Windows 10+ в разы быстрее Expand-Archive,
/// PowerShell остаётся запасным вариантом.
fn extract_zip(zip_path: &std::path::Path, dest_dir: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Не удалось создать {}: {}", dest_dir.display(), e))?;

    let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
    let tar = format!("{}\\System32\\tar.exe", system_root);
    if std::path::Path::new(&tar).exists() {
        let output = hidden_command(&tar)
            .args(["-xf", &zip_path.display().to_string(), "-C", &dest_dir.display().to_string()])
            .output();
        match output {
            Ok(o) if o.status.success() => return Ok(()),
            Ok(o) => println!("[CAMOUFOX] tar не справился, пробуем PowerShell: {}", String::from_utf8_lossy(&o.stderr).trim()),
            Err(e) => println!("[CAMOUFOX] tar не запустился ({}), пробуем PowerShell", e),
        }
    }

    let ps_script = format!(
        "Expand-Archive -Path '{}' -DestinationPath '{}' -Force",
        zip_path.display(),
        dest_dir.display()
    );
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .output()
        .map_err(|e| format!("PowerShell: {}", e))?;
    if !output.status.success() {
        return Err(format!("Распаковка: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    Ok(())
}

/// Запущен ли какой-нибудь процесс из папки camoufox (браузер пользователя)
fn camoufox_in_use(dir: &std::path::Path) -> bool {
    let dir_str = dir.display().to_string().replace('\'', "''");
    let script = format!(
        "@(Get-Process | Where-Object {{ $_.Path -and $_.Path.StartsWith('{}', [System.StringComparison]::OrdinalIgnoreCase) }}).Count",
        dir_str
    );
    match hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
    {
        Ok(o) if o.status.success() => {
            String::from_utf8_lossy(&o.stdout).trim().parse::<u32>().map(|n| n > 0).unwrap_or(true)
        }
        // Не смогли проверить — считаем, что занят, чтобы ничего не сломать
        _ => true,
    }
}

/// Удаляет всё, кроме активной версии (старые версии, legacy-файлы в корне, временные zip).
/// Ничего не трогает, пока из папки запущен браузер — повторит попытку при следующем старте.
fn cleanup_old_camoufox(dir: &std::path::Path, keep_version: &str) {
    if !dir.exists() {
        return;
    }
    if camoufox_in_use(dir) {
        println!("[CAMOUFOX] Браузер запущен — уборку старых версий откладываем");
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut removed = 0;
    for entry in entries.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == "version.json" || name == keep_version {
            continue;
        }
        let path = entry.path();
        let result = if path.is_dir() { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) };
        if result.is_ok() {
            removed += 1;
        }
    }
    if removed > 0 {
        println!("[CAMOUFOX] Удалено старых элементов: {}", removed);
    }
}

/// Уборка при старте приложения — в фоне, чтобы не задерживать окно
fn schedule_camoufox_cleanup() {
    std::thread::spawn(|| {
        if let Ok(dir) = get_camoufox_dir() {
            if let Some(manifest) = read_camoufox_manifest(&dir) {
                cleanup_old_camoufox(&dir, &manifest.version);
            }
        }
    });
}

#[tauri::command]
fn get_camoufox_status() -> CamoufoxStatus {
    camoufox_status()
}

#[tauri::command]
fn check_camoufox_installed() -> Result<bool, String> {
    Ok(camoufox_status().installed)
}

/// Есть ли на GitHub версия новее установленной
#[tauri::command]
async fn check_camoufox_update() -> Result<CamoufoxUpdateInfo, String> {
    let status = camoufox_status();
    let latest = fetch_latest_camoufox_release().await?;

    let update_available = match (&status.installed, &status.version) {
        (true, Some(installed)) => camoufox_version_newer(&latest.version, installed),
        // Установлен, но версия неизвестна (ручная распаковка) — обновляем
        (true, None) => true,
        (false, _) => true,
    };

    println!(
        "[CAMOUFOX] Установлена: {} · на GitHub: {} · обновление: {}",
        status.version.clone().unwrap_or_else(|| "нет".into()),
        latest.version,
        update_available
    );

    Ok(CamoufoxUpdateInfo {
        installed_version: status.version,
        latest_version: latest.version,
        update_available,
        size_mb: latest.size_mb,
    })
}

/// Скачивает и устанавливает Camoufox. Без `version` берёт последний релиз.
/// Прогресс — событие `camoufox-progress` {stage, percent, message, speed, version, mode}.
#[tauri::command]
async fn download_camoufox(app: tauri::AppHandle, version: Option<String>) -> Result<String, String> {
    let status = camoufox_status();
    let mode = if status.installed { "update" } else { "install" };

    let emit = move |stage: &str, percent: i64, message: String, extra: serde_json::Value| {
        let mut payload = serde_json::json!({
            "stage": stage, "percent": percent, "message": message, "mode": mode
        });
        if let (Some(obj), Some(extra_obj)) = (payload.as_object_mut(), extra.as_object()) {
            for (k, v) in extra_obj {
                obj.insert(k.clone(), v.clone());
            }
        }
        let _ = app.emit("camoufox-progress", payload);
    };

    // Какую версию ставим
    let release = match version {
        Some(v) => {
            let v = v.trim_start_matches('v').to_string();
            if let Some(mirrored) = fetch_camoufox_mirror(Some(&v)).await {
                mirrored
            } else {
            match fetch_camoufox_release_by_tag(&v).await {
                Ok(r) => r,
                Err(e) => {
                    println!("[CAMOUFOX] релиз v{} через API не получен ({}) — собираем ссылку сами", v, e);
                    camoufox_release_for_version(&v)
                }
            }
            }
        }
        None => match fetch_latest_camoufox_release().await {
            Ok(r) => r,
            Err(e) => {
                if status.installed {
                    println!("[CAMOUFOX] {} — оставляем установленную версию", e);
                    emit("done", 100, "Camoufox уже установлен".into(), serde_json::json!({ "version": status.version }));
                    return Ok("already_installed".to_string());
                }
                println!("[CAMOUFOX] {} — ставим встроенную версию {}", e, CAMOUFOX_FALLBACK_VERSION);
                camoufox_release_for_version(CAMOUFOX_FALLBACK_VERSION)
            }
        },
    };

    if status.installed && !status.legacy && status.version.as_deref() == Some(release.version.as_str()) {
        emit("done", 100, "Camoufox уже установлен".into(), serde_json::json!({ "version": release.version }));
        return Ok("already_installed".to_string());
    }

    install_camoufox_release(&release, &status, &emit).await
}

/// Скачивание, распаковка в папку версии и переключение version.json.
/// Вынесено из команды, чтобы прогонять без Tauri (см. тесты).
async fn install_camoufox_release(
    release: &CamoufoxRelease,
    status: &CamoufoxStatus,
    emit: &(dyn Fn(&str, i64, String, serde_json::Value) + Sync),
) -> Result<String, String> {
    use futures_util::StreamExt;
    use std::io::Write;

    let camoufox_dir = get_camoufox_dir()?;
    std::fs::create_dir_all(&camoufox_dir)
        .map_err(|e| format!("Не удалось создать папку: {}", e))?;

    let version_extra = serde_json::json!({ "version": release.version });

    // === ЭТАП 1: СКАЧИВАНИЕ ===
    let downloads_dir = camoufox_dir.join("downloads");
    std::fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Не удалось создать папку загрузок: {}", e))?;
    let zip_path = downloads_dir.join(format!("camoufox-{}{}", release.version, CAMOUFOX_ASSET_SUFFIX));
    let _ = std::fs::remove_file(&zip_path);

    emit("download", 0, "Подключение к серверу...".into(), version_extra.clone());
    println!("[CAMOUFOX] Скачивание v{} ({} MB): {}", release.version, release.size_mb, release.download_url);

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(std::time::Duration::from_secs(30))
        // Без общего .timeout(): архив больше гигабайта
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let response = client
        .get(&release.download_url)
        .header("User-Agent", "AEZAKMI-Pro")
        .send()
        .await
        .map_err(|e| format!("Ошибка загрузки: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("HTTP {}: {}", response.status(), release.download_url));
    }

    let total_size = response
        .content_length()
        .filter(|n| *n > 0)
        .unwrap_or(if release.size_mb > 0 { release.size_mb * 1024 * 1024 } else { CAMOUFOX_APPROX_SIZE });
    let mut downloaded: u64 = 0;
    let mut last_pct: i64 = -1;
    let start_time = std::time::Instant::now();
    let mut last_emit = std::time::Instant::now();
    let mut last_emit_bytes: u64 = 0;

    let mut file = std::fs::File::create(&zip_path)
        .map_err(|e| format!("Не удалось создать файл: {}", e))?;

    let mut stream = response.bytes_stream();
    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("Ошибка скачивания: {}", e))?;
        file.write_all(&chunk).map_err(|e| format!("Ошибка записи: {}", e))?;
        downloaded += chunk.len() as u64;

        let pct = ((downloaded as f64 / total_size as f64) * 100.0).min(99.0) as i64;
        // Обновляем индикатор при смене процента и не реже раза в секунду, чтобы при медленной
        // сети было видно, что загрузка идёт; скорость — за последний интервал, а не средняя
        let since_emit = last_emit.elapsed().as_secs_f64();
        if pct != last_pct || since_emit >= 1.0 {
            last_pct = pct;
            let mb = downloaded / 1024 / 1024;
            let total_mb = total_size / 1024 / 1024;
            let speed_mbps = if since_emit > 0.0 { ((downloaded - last_emit_bytes) as f64 / 1024.0 / 1024.0) / since_emit } else { 0.0 };
            last_emit = std::time::Instant::now();
            last_emit_bytes = downloaded;
            emit(
                "download",
                pct,
                format!("{} / {} MB", mb, total_mb),
                serde_json::json!({
                    "speed": format!("{:.1} MB/s", speed_mbps),
                    "downloaded": mb,
                    "totalMb": total_mb,
                    "version": release.version,
                }),
            );
        }
    }
    file.flush().map_err(|e| format!("Ошибка записи: {}", e))?;
    drop(file);
    println!("[CAMOUFOX] Скачано: {} MB за {} сек", downloaded / 1024 / 1024, start_time.elapsed().as_secs());

    // === ЭТАП 2: РАСПАКОВКА в папку версии ===
    emit("extract", 0, "Распаковка Camoufox...".into(), version_extra.clone());
    let target_dir = camoufox_dir.join(&release.version);
    if target_dir.exists() {
        // Недораспакованный остаток прошлой попытки
        let _ = std::fs::remove_dir_all(&target_dir);
    }

    let extract_result = extract_zip(&zip_path, &target_dir);
    let _ = std::fs::remove_file(&zip_path);
    extract_result?;

    let exe = match CAMOUFOX_EXE_NAMES.iter().map(|n| target_dir.join(n)).find(|p| p.exists()) {
        Some(p) => p,
        None => find_camoufox_exe(&target_dir)
            .ok_or_else(|| "Исполняемый файл браузера (camoucat.exe) не найден после распаковки".to_string())?,
    };
    let exe_rel = exe
        .strip_prefix(&camoufox_dir)
        .map_err(|_| "Неожиданный путь к исполняемому файлу браузера".to_string())?
        .to_string_lossy()
        .replace('\\', "/");

    // === ЭТАП 3: ПЕРЕКЛЮЧЕНИЕ ===
    let installed_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    write_camoufox_manifest(
        &camoufox_dir,
        &CamoufoxManifest { version: release.version.clone(), exe: exe_rel, installed_at },
    )?;
    println!("[CAMOUFOX] Установлен v{}: {}", release.version, exe.display());

    emit("done", 100, format!("Camoufox {} установлен", release.version), version_extra);

    // Старые версии убираем в фоне — если браузер запущен, уборка подождёт следующего старта
    let keep = release.version.clone();
    std::thread::spawn(move || cleanup_old_camoufox(&camoufox_dir, &keep));

    Ok(if status.installed { "updated".to_string() } else { "installed".to_string() })
}

#[cfg(test)]
mod camoufox_version_tests {
    use super::*;

    /// Сеть + локальный прокси (scratchpad/local_proxy.cjs на 18080, логин tester / p@ss:w0rd):
    /// запрос должен пройти через прокси с авторизацией и вернуть гео выходного IP
    #[tokio::test]
    #[ignore]
    async fn checks_proxy_via_local_http_proxy() {
        let input = ProxyCheckInput {
            kind: Some("http".into()),
            host: "127.0.0.1".into(),
            port: serde_json::json!("18080"),
            username: Some("tester".into()),
            password: Some("p@ss:w0rd".into()),
        };
        assert_eq!(proxy_url_for(&input).unwrap(), "http://tester:p%40ss%3Aw0rd@127.0.0.1:18080");
        let result = check_proxy(input).await.unwrap();
        println!("{}", result);
        assert_eq!(result["ok"], true, "{}", result);
        assert!(result["countryCode"].as_str().map(|c| c.len() == 2).unwrap_or(false));
        assert!(result["timezone"].as_str().map(|t| t.contains('/')).unwrap_or(false));

        // Неверный пароль → прокси отвечает 407, проверка должна вернуть ok=false, а не упасть
        let bad = ProxyCheckInput {
            kind: Some("http".into()),
            host: "127.0.0.1".into(),
            port: serde_json::json!(18080),
            username: Some("tester".into()),
            password: Some("wrong".into()),
        };
        let r = check_proxy(bad).await.unwrap();
        assert_eq!(r["ok"], false, "{}", r);
    }

    #[test]
    fn socks5_proxy_url_uses_remote_dns() {
        let input = ProxyCheckInput {
            kind: Some("socks5".into()),
            host: "1.2.3.4".into(),
            port: serde_json::json!(1080),
            username: None,
            password: None,
        };
        assert_eq!(proxy_url_for(&input).unwrap(), "socks5h://1.2.3.4:1080");
    }

    /// Сеть: последний релиз на GitHub и сборка для Windows x64 в нём
    #[tokio::test]
    #[ignore]
    async fn fetches_latest_release() {
        let release = fetch_latest_camoufox_release().await.expect("GitHub API");
        println!("latest: {} {} MB {}", release.version, release.size_mb, release.download_url);
        assert!(release.download_url.ends_with(CAMOUFOX_ASSET_SUFFIX));
        assert!(camoufox_version_newer(&release.version, CAMOUFOX_LEGACY_VERSION));
    }

    /// Полная установка последней версии в реальный %LOCALAPPDATA% (≈1.3 ГБ)
    #[tokio::test]
    #[ignore]
    async fn real_install_latest() {
        let release = fetch_latest_camoufox_release().await.expect("GitHub API");
        let status = camoufox_status();
        let progress = |stage: &str, pct: i64, msg: String, _extra: serde_json::Value| {
            if pct % 10 == 0 || stage != "download" {
                println!("[{}] {}% {}", stage, pct, msg);
            }
        };
        let result = install_camoufox_release(&release, &status, &progress).await.expect("install");
        println!("result: {}", result);
        let after = camoufox_status();
        assert!(after.installed && !after.legacy);
        assert_eq!(after.version.as_deref(), Some(release.version.as_str()));
        assert!(std::path::Path::new(after.exe_path.as_ref().unwrap()).exists());
    }

    #[test]
    fn parses_beta_versions() {
        assert_eq!(parse_camoufox_version("159.0-beta.43"), (159, 0, 0, 43));
        assert_eq!(parse_camoufox_version("v158.0.1-beta.41"), (158, 0, 1, 41));
        assert_eq!(parse_camoufox_version("135.0.1-beta.24"), (135, 0, 1, 24));
        assert_eq!(parse_camoufox_version("160.0"), (160, 0, 0, u32::MAX));
    }

    #[test]
    fn finds_camoucat_or_camoufox_exe() {
        let dir = std::env::temp_dir().join(format!("aezakmi-exe-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("159.0-beta.48")).unwrap();
        assert!(find_camoufox_exe(&dir).is_none());
        std::fs::write(dir.join("159.0-beta.48").join("camoucat.exe"), b"x").unwrap();
        let found = find_camoufox_exe(&dir).expect("camoucat.exe должен находиться");
        assert!(found.ends_with("camoucat.exe"));
        std::fs::write(dir.join("camoufox.exe"), b"x").unwrap();
        assert!(find_camoufox_exe(&dir).is_some());
        let url = camoufox_release_for_version("159.0-beta.48").download_url;
        assert_eq!(url, "https://github.com/daijro/camoucat/releases/download/v159.0-beta.48/camoucat-159.0-beta.48-win.x86_64.zip");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn compares_versions() {
        assert!(camoufox_version_newer("159.0-beta.43", "135.0.1-beta.24"));
        assert!(camoufox_version_newer("159.0-beta.43", "159.0-beta.42"));
        assert!(camoufox_version_newer("160.0", "160.0-beta.50"));
        assert!(!camoufox_version_newer("158.0.1-beta.41", "159.0-beta.43"));
        assert!(!camoufox_version_newer("159.0-beta.43", "159.0-beta.43"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            println!("[STARTUP] AEZAKMI Pro v3.7.1");
            
            // Camoufox скачивается и обновляется через UI; при старте подчищаем
            // старые версии, если браузер сейчас не запущен
            schedule_camoufox_cleanup();
            fit_main_window(app.handle());
            
            #[cfg(debug_assertions)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.open_devtools();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_profile,
            aezakmi_api_request,
            get_device_identity,
            check_node_installed,
            check_browsers_installed,
            download_and_run_nodejs_installer,
            install_playwright_browsers_cmd,
            check_and_install_nodejs,
            check_and_install_playwright,
            download_update,
            install_update,
            copy_directory,
            write_file,
            check_playwright_installed,
            install_node_runtime,
            install_playwright_runtime,
            start_cookie_bot,
            stop_cookie_bot,
            get_playwright_version,
            update_playwright_runtime,
            check_camoufox_installed,
            get_camoufox_status,
            check_camoufox_update,
            download_camoufox,
            proxys_api_request,
            psb_api_request,
            check_proxy,
            fetch_url,
            write_storage_backup,
            read_storage_backup
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application")
}

// ============================================================================
// HELPERS: Получение путей к bundled Node.js
// ============================================================================

/// Получает директорию приложения (рядом с exe)
fn get_app_dir() -> Result<std::path::PathBuf, String> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .ok_or_else(|| "Не удалось определить директорию приложения".to_string())
}

/// Находит путь к node.exe — сначала bundled, потом system
fn get_node_exe() -> Result<std::path::PathBuf, String> {
    // 1. Bundled node рядом с exe: {app_dir}/node/node.exe
    if let Ok(app_dir) = get_app_dir() {
        let bundled = app_dir.join("node").join("node.exe");
        if bundled.exists() {
            println!("[NODE] Используем bundled: {}", bundled.display());
            return Ok(bundled);
        }
    }
    
    // 2. Dev mode: ищем в корне проекта AEZAKMI-Portable-CLEAN/node/
    if let Ok(exe) = std::env::current_exe() {
        // exe: src-tauri/target/debug/app.exe → вверх 5 уровней до AEZAKMI-Portable-CLEAN
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                let dev_node = parent.join("node").join("node.exe");
                if dev_node.exists() {
                    println!("[NODE] Используем dev node: {}", dev_node.display());
                    return Ok(dev_node);
                }
                dir = parent;
            }
        }
    }
    
    // 3. System node (в PATH)
    let check = std::process::Command::new("node").arg("--version").output();
    if let Ok(output) = check {
        if output.status.success() {
            println!("[NODE] Используем системный node");
            return Ok(std::path::PathBuf::from("node"));
        }
    }
    
    Err("Node.js не найден! Ни bundled, ни системный.".to_string())
}

/// Получает PATH с добавленным bundled node/
fn get_enhanced_path() -> String {
    let base_path = std::env::var("PATH").unwrap_or_default();
    
    if let Ok(app_dir) = get_app_dir() {
        let node_dir = app_dir.join("node");
        if node_dir.exists() {
            return format!("{};{}", node_dir.display(), base_path);
        }
    }
    
    // Dev mode
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                let node_dir = parent.join("node");
                if node_dir.exists() {
                    return format!("{};{}", node_dir.display(), base_path);
                }
                dir = parent;
            }
        }
    }
    
    base_path
}

// ============================================================================
// ============================================================================
// HELPERS: NODE_PATH
// ============================================================================

/// Получает путь к NODE_PATH (для require('playwright-core'))
/// Приоритет: AppData modules → bundled modules → dev node_modules
fn get_node_path() -> String {
    let mut paths = Vec::new();
    
    // 1. AppData: %LOCALAPPDATA%/AEZAKMI Pro/playwright/modules/
    if let Ok(modules) = get_modules_dir() {
        if modules.exists() {
            paths.push(modules.display().to_string());
        }
    }
    
    // 2. Bundled рядом с exe (fallback)
    if let Ok(app_dir) = get_app_dir() {
        let pw_modules = app_dir.join("playwright").join("modules");
        if pw_modules.exists() {
            paths.push(pw_modules.display().to_string());
        }
        let pw_nm = app_dir.join("playwright").join("node_modules");
        if pw_nm.exists() {
            paths.push(pw_nm.display().to_string());
        }
    }
    
    // 3. Dev mode
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                let pw_modules = parent.join("playwright").join("node_modules");
                if pw_modules.exists() {
                    paths.push(pw_modules.display().to_string());
                    break;
                }
                dir = parent;
            }
        }
    }
    
    paths.join(";")
}

#[tauri::command]
fn open_profile(_app: tauri::AppHandle, app_path: String, args: String) -> Result<(), String> {
    use std::process::Command;

    let script_name = match app_path.as_str() {
        "playwright" | "advanced-antidetect" => "launch_playwright.cjs",
        _ => return Err(format!("Unknown launcher: {}", app_path)),
    };

    // Находим bundled node.exe
    let node_exe = get_node_exe()?;
    let cache_dir = get_playwright_cache_dir()?;
    let node_path_env = get_node_path();
    let enhanced_path = get_enhanced_path();
    
    // Директория профилей — в AppData (записываемая, в отличие от Program Files!)
    let data_dir = get_data_dir()?;
    let profiles_dir = data_dir.join("profiles");
    std::fs::create_dir_all(&profiles_dir)
        .map_err(|e| format!("Не удалось создать директорию профилей: {}", e))?;
    
    // Write payload to temp file (avoids Windows command line length limits with cookies)
    let payload_file = profiles_dir.join(format!(".launch_payload_{}.json", std::process::id()));
    std::fs::write(&payload_file, &args)
        .map_err(|e| format!("Не удалось записать payload: {}", e))?;
    
    // Находим скрипт
    let app_dir = get_app_dir()?;
    let mut script_path = app_dir.join("scripts").join(script_name);
    
    if !script_path.exists() {
        // Dev mode: ищем в корне проёкта
        if let Ok(exe) = std::env::current_exe() {
            let mut dir = exe.as_path();
            for _ in 0..6 {
                if let Some(parent) = dir.parent() {
                    let alt = parent.join("scripts").join(script_name);
                    if alt.exists() {
                        script_path = alt;
                        break;
                    }
                    dir = parent;
                }
            }
        }
    }
    
    if !script_path.exists() {
        return Err(format!("Скрипт не найден: {:?}", script_path));
    }
    
    println!("[LAUNCH] Node: {:?}", node_exe);
    println!("[LAUNCH] Script: {:?}", script_path);
    println!("[LAUNCH] Cache: {:?}", cache_dir);
    println!("[LAUNCH] Profiles: {:?}", profiles_dir);
    
    let mut cmd = Command::new(&node_exe);
    cmd.arg(&script_path)
       .arg(format!("--payload-file={}", payload_file.display()))
       .env("PLAYWRIGHT_BROWSERS_PATH", &cache_dir)
       .env("NODE_PATH", &node_path_env)
       .env("PATH", &enhanced_path)
       .env("AEZAKMI_PROFILES_DIR", &profiles_dir)
       .current_dir(&profiles_dir); // CWD = записываемая папка!
    
    // В PROD режиме скрываем консоль, но сохраняем stderr в лог
    #[cfg(all(not(debug_assertions), target_os = "windows"))]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    
    // В DEV режиме показываем логи
    #[cfg(debug_assertions)]
    {
        use std::process::Stdio;
        cmd.stdout(Stdio::inherit());
        cmd.stderr(Stdio::inherit());
    }
    
    let child = cmd.spawn().map_err(|e| format!("Ошибка запуска: {}", e))?;
    println!("[LAUNCH] PID: {:?}", child.id());
    Ok(())
}

#[tauri::command]
async fn check_and_install_nodejs() -> Result<String, String> {
    // Проверяем bundled node первым, потом системный
    match get_node_exe() {
        Ok(node_path) => {
            let check = std::process::Command::new(&node_path).arg("--version").output();
            match check {
                Ok(output) if output.status.success() => {
                    let version = String::from_utf8_lossy(&output.stdout);
                    Ok(format!("Node.js найден: {} ({})", version.trim(), node_path.display()))
                }
                _ => Err("Node.js найден но не работает".to_string())
            }
        }
        Err(e) => Err(e)
    }
}

// ============================================================================
// AEZAKMI API: лицензии, устройства и синхронизация (сервер aezakmi.app)
// Ключи больше не зашиты в приложение: их проверяет сервер.
// ============================================================================

const AEZAKMI_API_DEFAULT_BASE: &str = "https://aezakmi.app";

/// Адрес сервера. Переменная AEZAKMI_API_BASE позволяет указать локальный сервер при разработке.
fn aezakmi_api_base() -> String {
    std::env::var("AEZAKMI_API_BASE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| AEZAKMI_API_DEFAULT_BASE.to_string())
        .trim_end_matches('/')
        .to_string()
}

/// Запрос к серверу AEZAKMI. Возвращает `{status, body}` при любом HTTP-коде,
/// чтобы фронтенд различал коды ошибок сервера (key_expired, device_limit и т.д.).
/// Ошибкой считается только отсутствие связи.
#[tauri::command]
async fn aezakmi_api_request(
    method: String,
    path: String,
    token: Option<String>,
    json_body: Option<serde_json::Value>,
    app_version: Option<String>,
) -> Result<serde_json::Value, String> {
    let url = format!("{}{}", aezakmi_api_base(), path);
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let mut request = match method.to_uppercase().as_str() {
        "GET" => client.get(&url),
        "POST" => client.post(&url),
        "PATCH" => client.patch(&url),
        "DELETE" => client.delete(&url),
        other => return Err(format!("Неподдерживаемый метод: {}", other)),
    };
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        request = request.header("Authorization", format!("Bearer {}", t));
    }
    let version = app_version.unwrap_or_default();
    if !version.is_empty() {
        request = request.header("X-App-Version", &version);
    }
    if let Some(body) = json_body {
        request = request
            .header("Content-Type", "application/json")
            .body(serde_json::to_string(&body).map_err(|e| format!("JSON: {}", e))?);
    }

    let response = request
        .header("Accept", "application/json")
        .header("User-Agent", format!("AEZAKMI/{}", if version.is_empty() { "dev" } else { &version }))
        .send()
        .await
        .map_err(|e| format!("Нет связи с сервером AEZAKMI: {}", e))?;

    let status = response.status().as_u16();
    let text = response
        .text()
        .await
        .map_err(|e| format!("Ошибка чтения ответа: {}", e))?;
    let body = serde_json::from_str::<serde_json::Value>(&text).unwrap_or_else(|_| {
        serde_json::json!({
            "error": "bad_response",
            "message": format!("Сервер вернул неожиданный ответ (HTTP {})", status)
        })
    });
    println!("[API] {} {} → {}", method, path, status);
    Ok(serde_json::json!({ "status": status, "body": body }))
}

// ─── Проверка прокси ─────────────────────────────────────────────────
// Запрос идёт ЧЕРЕЗ прокси, поэтому страна/город/часовой пояс берутся
// по реальному выходному IP, а не по адресу шлюза провайдера (шлюзы часто
// стоят в NL/DE, а выходные IP — в нужной стране).

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProxyCheckInput {
    #[serde(rename = "type")]
    kind: Option<String>,
    host: String,
    port: serde_json::Value,
    username: Option<String>,
    password: Option<String>,
}

fn proxy_url_for(input: &ProxyCheckInput) -> Result<String, String> {
    let kind = input.kind.clone().unwrap_or_else(|| "http".into()).to_lowercase();
    let scheme = match kind.as_str() {
        // socks5h — DNS резолвится на стороне прокси, как в браузере
        "socks5" | "socks5h" | "socks" => "socks5h",
        "socks4" | "socks4a" => return Err("Проверка SOCKS4 не поддерживается, используйте SOCKS5 или HTTP".into()),
        _ => "http",
    };
    let port = match &input.port {
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => s.trim().to_string(),
        _ => String::new(),
    };
    if input.host.trim().is_empty() || port.is_empty() {
        return Err("Не указан хост или порт прокси".into());
    }
    let auth = match (&input.username, &input.password) {
        (Some(u), Some(p)) if !u.is_empty() => format!(
            "{}:{}@",
            urlencoding_encode(u),
            urlencoding_encode(p)
        ),
        (Some(u), None) if !u.is_empty() => format!("{}@", urlencoding_encode(u)),
        _ => String::new(),
    };
    Ok(format!("{}://{}{}:{}", scheme, auth, input.host.trim(), port))
}

/// Минимальное percent-encoding для логина/пароля в URL прокси
fn urlencoding_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// Проверяет прокси и возвращает гео выходного IP:
/// `{ ok, ip, country, countryCode, region, city, timezone, lat, lon, latencyMs, error }`
#[tauri::command]
async fn check_proxy(proxy: ProxyCheckInput) -> Result<serde_json::Value, String> {
    let proxy_url = match proxy_url_for(&proxy) {
        Ok(u) => u,
        Err(e) => return Ok(serde_json::json!({ "ok": false, "error": e })),
    };
    let proxy_cfg = reqwest::Proxy::all(&proxy_url).map_err(|e| format!("Некорректный прокси: {}", e))?;
    let client = reqwest::Client::builder()
        .proxy(proxy_cfg)
        .connect_timeout(std::time::Duration::from_secs(12))
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0")
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let started = std::time::Instant::now();

    // Источник 1: ip-api.com (отдаёт гео сразу, без лимита по IP прокси проблем нет)
    let primary = "http://ip-api.com/json/?fields=status,message,query,country,countryCode,regionName,city,timezone,lat,lon";
    let mut last_error = String::new();
    match client.get(primary).send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(v) = resp.text().await.ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).ok_or(()) {
                if v.get("status").and_then(|s| s.as_str()) == Some("success") {
                    return Ok(serde_json::json!({
                        "ok": true,
                        "ip": v.get("query"),
                        "country": v.get("country"),
                        "countryCode": v.get("countryCode"),
                        "region": v.get("regionName"),
                        "city": v.get("city"),
                        "timezone": v.get("timezone"),
                        "lat": v.get("lat"),
                        "lon": v.get("lon"),
                        "latencyMs": started.elapsed().as_millis() as u64,
                        "source": "ip-api",
                    }));
                }
                last_error = v.get("message").and_then(|m| m.as_str()).unwrap_or("ip-api: fail").to_string();
            }
        }
        Ok(resp) => last_error = format!("ip-api HTTP {}", resp.status()),
        Err(e) => last_error = format!("{}", e),
    }

    // Источник 2: ipwho.is (https)
    match client.get("https://ipwho.is/").send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(v) = resp.text().await.ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).ok_or(()) {
                if v.get("success").and_then(|s| s.as_bool()) != Some(false) && v.get("ip").is_some() {
                    return Ok(serde_json::json!({
                        "ok": true,
                        "ip": v.get("ip"),
                        "country": v.get("country"),
                        "countryCode": v.get("country_code"),
                        "region": v.get("region"),
                        "city": v.get("city"),
                        "timezone": v.pointer("/timezone/id"),
                        "lat": v.get("latitude"),
                        "lon": v.get("longitude"),
                        "latencyMs": started.elapsed().as_millis() as u64,
                        "source": "ipwho",
                    }));
                }
            }
        }
        Ok(resp) => last_error = format!("{}; ipwho HTTP {}", last_error, resp.status()),
        Err(e) => last_error = format!("{}; {}", last_error, e),
    }

    // Источник 3: только IP (ipify), гео — отдельным запросом без прокси
    match client.get("https://api.ipify.org?format=json").send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(v) = resp.text().await.ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).ok_or(()) {
                if let Some(ip) = v.get("ip").and_then(|s| s.as_str()) {
                    let latency = started.elapsed().as_millis() as u64;
                    let direct = reqwest::Client::builder()
                        .timeout(std::time::Duration::from_secs(10))
                        .build()
                        .ok();
                    if let Some(direct) = direct {
                        let url = format!("http://ip-api.com/json/{}?fields=status,country,countryCode,regionName,city,timezone,lat,lon", ip);
                        if let Ok(g) = direct.get(&url).send().await {
                            if let Ok(gv) = g.text().await.ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).ok_or(()) {
                                if gv.get("status").and_then(|s| s.as_str()) == Some("success") {
                                    return Ok(serde_json::json!({
                                        "ok": true, "ip": ip,
                                        "country": gv.get("country"), "countryCode": gv.get("countryCode"),
                                        "region": gv.get("regionName"), "city": gv.get("city"),
                                        "timezone": gv.get("timezone"), "lat": gv.get("lat"), "lon": gv.get("lon"),
                                        "latencyMs": latency, "source": "ipify+ip-api",
                                    }));
                                }
                            }
                        }
                    }
                    return Ok(serde_json::json!({ "ok": true, "ip": ip, "latencyMs": latency, "source": "ipify" }));
                }
            }
        }
        Ok(resp) => last_error = format!("{}; ipify HTTP {}", last_error, resp.status()),
        Err(e) => last_error = format!("{}; {}", last_error, e),
    }

    Ok(serde_json::json!({
        "ok": false,
        "error": if last_error.is_empty() { "Прокси не отвечает".to_string() } else { last_error },
        "latencyMs": started.elapsed().as_millis() as u64,
    }))
}

/// GET-запрос по произвольной ссылке без прокси (смена IP у мобильных прокси:
/// SX.org, iProxy, MobileProxy — провайдер ротирует IP по обращению к URL).
/// Возвращает `{status, body}`; ошибкой считается только отсутствие связи.
#[tauri::command]
async fn fetch_url(url: String) -> Result<serde_json::Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Ссылка должна начинаться с http:// или https://".into());
    }
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("AEZAKMI/3.6")
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;
    let response = client.get(&url).send().await.map_err(|e| format!("Нет связи: {}", e))?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    let body: String = text.chars().take(4000).collect();
    Ok(serde_json::json!({ "status": status, "body": body }))
}

/// Файл страховки localStorage: %LOCALAPPDATA%/AEZAKMI Pro/data/storage-backup.json.
/// Лежит рядом с профилями браузера, а не в папке WebView — переживает переустановку с галочкой «удалить данные».
fn storage_backup_path() -> Result<std::path::PathBuf, String> {
    let dir = get_data_dir()?.join("data");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку данных: {}", e))?;
    Ok(dir.join("storage-backup.json"))
}

#[tauri::command]
fn write_storage_backup(contents: String) -> Result<(), String> {
    let path = storage_backup_path()?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, contents).map_err(|e| format!("Запись резервной копии: {}", e))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Замена резервной копии: {}", e))?;
    Ok(())
}

#[tauri::command]
fn read_storage_backup() -> Result<Option<String>, String> {
    let path = storage_backup_path()?;
    if !path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&path).map(Some).map_err(|e| format!("Чтение резервной копии: {}", e))
}

/// Подгоняет окно под рабочую область монитора: на ноутбуках с масштабом 125–150%
/// окно 1280×820 не влезало по высоте, и нижняя часть интерфейса оказывалась за панелью задач.
fn fit_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let Ok(Some(monitor)) = window.current_monitor() else { return };
    let scale = monitor.scale_factor();
    let work = monitor.work_area();
    let avail_w = work.size.width as f64 / scale;
    let avail_h = work.size.height as f64 / scale;
    let Ok(size) = window.outer_size() else { return };
    let cur_w = size.width as f64 / scale;
    let cur_h = size.height as f64 / scale;
    // Оставляем небольшой отступ, чтобы рамка окна не упиралась в край
    let target_w = cur_w.min(avail_w - 16.0).max(900.0);
    let target_h = cur_h.min(avail_h - 16.0).max(600.0);
    if (target_w - cur_w).abs() > 1.0 || (target_h - cur_h).abs() > 1.0 {
        let _ = window.set_size(tauri::LogicalSize::new(target_w, target_h));
    }
    let _ = window.center();
    println!(
        "[STARTUP] Окно {}×{} (доступно {}×{}, масштаб {:.2})",
        target_w as i32, target_h as i32, avail_w as i32, avail_h as i32, scale
    );
}

/// Стабильный идентификатор устройства для привязки ключа: случайная строка,
/// один раз сохранённая в %LOCALAPPDATA%/AEZAKMI Pro/device_id (переживает переустановку).
#[tauri::command]
fn get_device_identity() -> Result<serde_json::Value, String> {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};

    let local = std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA не найден".to_string())?;
    let dir = std::path::PathBuf::from(local).join("AEZAKMI Pro");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку данных: {}", e))?;
    let file = dir.join("device_id");

    let mut id = std::fs::read_to_string(&file).map(|s| s.trim().to_string()).unwrap_or_default();
    if id.len() < 16 {
        // Без внешних крейтов: случайные ключи RandomState + время + pid дают достаточно энтропии
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut parts = Vec::new();
        for i in 0..4u64 {
            let mut hasher = RandomState::new().build_hasher();
            hasher.write_u128(nanos);
            hasher.write_u32(std::process::id());
            hasher.write_u64(i);
            parts.push(format!("{:016x}", hasher.finish()));
        }
        id = parts.join("").chars().take(48).collect();
        std::fs::write(&file, &id).map_err(|e| format!("Не удалось сохранить device_id: {}", e))?;
    }

    let name = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "PC".to_string());
    let os = if cfg!(target_os = "windows") { "Windows" } else { std::env::consts::OS };
    Ok(serde_json::json!({ "id": id, "name": name, "os": os }))
}

// Команда для проверки статуса установки
#[tauri::command]
async fn check_and_install_playwright() -> Result<String, String> {
    // Проверяем Node.js (bundled или system)
    let node_ok = get_node_exe().is_ok();
    
    // Проверяем наличие Chromium в кеше
    let chromium_ok = match get_playwright_cache_dir() {
        Ok(cache_dir) => {
            // Ищем любую папку chromium-*
            if cache_dir.exists() {
                std::fs::read_dir(&cache_dir)
                    .ok()
                    .map(|entries| entries.filter_map(|e| e.ok())
                        .any(|e| e.file_name().to_string_lossy().starts_with("chromium-")))
                    .unwrap_or(false)
            } else {
                false
            }
        }
        Err(_) => false,
    };
    
    let mut status = Vec::new();
    status.push(format!("Node.js: {}", if node_ok { "установлен" } else { "НЕ установлен" }));
    status.push(format!("Playwright: {}", if chromium_ok { "установлен" } else { "НЕ установлен" }));
    
    if node_ok && chromium_ok {
        Ok(format!("Все компоненты установлены!\n{}", status.join("\n")))
    } else {
        Ok(format!("Некоторые компоненты отсутствуют:\n{}", status.join("\n")))
    }
}

// ============================================================================
// PROXYS.IO API PROXY
// ============================================================================
// Proxys.io не отдаёт CORS-заголовки (а OPTIONS /buy отвечает 405), поэтому
// прямой fetch из webview блокируется браузером. Все запросы идут через Rust.

const PROXYS_API_BASE: &str = "https://proxys.world/api/v2";

/// Универсальный проксирующий запрос к API Proxys.io.
/// method: "GET" | "POST"; path: например "/balance" или "/services".
/// query: параметры строки запроса; body: JSON-тело для POST.
/// Возвращает распарсенный JSON — как при успехе, так и при ошибке API
/// (у Proxys.io ошибки приходят с HTTP 400 и телом {"success":false,"error":{...}}).
#[tauri::command]
async fn proxys_api_request(
    method: String,
    path: String,
    query: Option<HashMap<String, String>>,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let mut url = format!("{}{}", PROXYS_API_BASE, path);

    if let Some(params) = &query {
        if !params.is_empty() {
            let qs: Vec<String> = params
                .iter()
                .map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v)))
                .collect();
            url = format!("{}?{}", url, qs.join("&"));
        }
    }

    // Ключ не логируем — в url он присутствует как query-параметр
    println!("[PROXYS] {} {}", method, path);

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let request = match method.to_uppercase().as_str() {
        "POST" => {
            let payload = body.unwrap_or(serde_json::json!({}));
            client
                .post(&url)
                .header("Content-Type", "application/json")
                .body(serde_json::to_string(&payload).map_err(|e| format!("JSON: {}", e))?)
        }
        "GET" => client.get(&url),
        other => return Err(format!("Неподдерживаемый метод: {}", other)),
    };

    let response = request
        .header("Accept", "application/json")
        .header("User-Agent", "AEZAKMI-Pro")
        .send()
        .await
        .map_err(|e| {
            eprintln!("[PROXYS] ✗ сеть: {}", e);
            format!("Нет связи с Proxys.io: {}", e)
        })?;

    let status = response.status();
    let text = response.text().await.map_err(|e| {
        eprintln!("[PROXYS] ✗ чтение ответа: {}", e);
        format!("Ошибка чтения ответа: {}", e)
    })?;

    println!(
        "[PROXYS] ← HTTP {} ({} байт): {}",
        status.as_u16(),
        text.len(),
        text.chars().take(160).collect::<String>()
    );

    match serde_json::from_str::<serde_json::Value>(&text) {
        // Тело с ошибкой API отдаём фронтенду как есть — там разбирается error.message
        Ok(json) => Ok(json),
        Err(_) => Err(format!(
            "Proxys.io вернул неожиданный ответ (HTTP {}): {}",
            status.as_u16(),
            text.chars().take(200).collect::<String>()
        )),
    }
}

// ============================================================================
// PSB PROXY API PROXY
// ============================================================================
// psbproxy.io отдаёт Access-Control-Allow-Origin: https://psbproxy.io —
// жёстко зашитый origin, поэтому из webview запросы тоже не проходят.

const PSB_API_BASE: &str = "https://psbproxy.io";

/// Запрос к API PSB Proxy.
/// Авторизация — заголовок `Authorization: Bearer <token>`.
/// Тело бывает двух видов: JSON (available_states/cities/asns) и
/// multipart/form-data (generate-proxy-list, rotate-ip) — как в их Postman-коллекции.
#[tauri::command]
async fn psb_api_request(
    method: String,
    path: String,
    token: String,
    query: Option<HashMap<String, String>>,
    json_body: Option<serde_json::Value>,
    form_body: Option<HashMap<String, String>>,
) -> Result<serde_json::Value, String> {
    let mut url = format!("{}{}", PSB_API_BASE, path);

    if let Some(params) = &query {
        if !params.is_empty() {
            let qs: Vec<String> = params
                .iter()
                .map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v)))
                .collect();
            url = format!("{}?{}", url, qs.join("&"));
        }
    }

    println!("[PSB] {} {}", method, path);

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP клиент: {}", e))?;

    let mut request = match method.to_uppercase().as_str() {
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "DELETE" => client.delete(&url),
        "GET" => client.get(&url),
        other => return Err(format!("Неподдерживаемый метод: {}", other)),
    };

    // Токен уже приходит с префиксом Bearer, если пользователь его указал
    let auth = if token.to_lowercase().starts_with("bearer ") {
        token.clone()
    } else {
        format!("Bearer {}", token)
    };
    request = request.header("Authorization", auth);

    if let Some(json) = json_body {
        request = request
            .header("Content-Type", "application/json")
            .body(serde_json::to_string(&json).map_err(|e| format!("JSON: {}", e))?);
    } else if let Some(form) = form_body {
        // Собираем multipart вручную — так же, как это делает их Postman-коллекция
        const BOUNDARY: &str = "----AEZAKMIFormBoundary7MA4YWxkTrZu0gW";
        let mut body = String::new();
        for (key, value) in &form {
            body.push_str(&format!("--{}\r\n", BOUNDARY));
            body.push_str(&format!(
                "Content-Disposition: form-data; name=\"{}\"\r\n\r\n",
                key
            ));
            body.push_str(value);
            body.push_str("\r\n");
        }
        body.push_str(&format!("--{}--\r\n", BOUNDARY));

        request = request
            .header(
                "Content-Type",
                format!("multipart/form-data; boundary={}", BOUNDARY),
            )
            .body(body);
    }

    let response = request
        .header("Accept", "application/json")
        .header("User-Agent", "AEZAKMI-Pro")
        .send()
        .await
        .map_err(|e| {
            eprintln!("[PSB] ✗ сеть: {}", e);
            format!("Нет связи с PSB Proxy: {}", e)
        })?;

    let status = response.status();
    let text = response.text().await.map_err(|e| {
        eprintln!("[PSB] ✗ чтение ответа: {}", e);
        format!("Ошибка чтения ответа: {}", e)
    })?;

    println!(
        "[PSB] ← HTTP {} ({} байт): {}",
        status.as_u16(),
        text.len(),
        text.chars().take(160).collect::<String>()
    );

    match serde_json::from_str::<serde_json::Value>(&text) {
        Ok(json) => {
            // У PSB ошибки приходят как {"message":"..."} с кодом 4xx —
            // сообщаем о них явно, иначе фронтенд примет их за данные
            if !status.is_success() {
                let message = json
                    .get("message")
                    .and_then(|m| m.as_str())
                    .unwrap_or("неизвестная ошибка");
                return Err(format!("PSB Proxy: {} (HTTP {})", message, status.as_u16()));
            }
            Ok(json)
        }
        Err(_) => Err(format!(
            "PSB Proxy вернул неожиданный ответ (HTTP {}): {}",
            status.as_u16(),
            text.chars().take(200).collect::<String>()
        )),
    }
}

/// Минимальное percent-кодирование для query-параметров
fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

// ============================================================================
// СИСТЕМА АВТООБНОВЛЕНИЙ
// ============================================================================

/// Скачивает файл обновления с GitHub
#[tauri::command]
async fn download_update(app: tauri::AppHandle, url: String) -> Result<String, String> {
    use std::io::Write;
    use futures_util::StreamExt;
    
    println!("[UPDATE] Начинаем скачивание: {}", url);
    
    // Определяем путь для сохранения
    let temp_dir = std::env::temp_dir();
    let file_name = url.split('/').last().unwrap_or("aezakmi_update.exe");
    let file_path = temp_dir.join(file_name);
    
    println!("[UPDATE] Путь сохранения: {:?}", file_path);
    
    // Скачиваем файл
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Ошибка HTTP клиента: {}", e))?;
    
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Ошибка при скачивании: {}", e))?;
    
    if !response.status().is_success() {
        return Err(format!("HTTP ошибка: {}", response.status()));
    }
    
    let total_size = response.content_length().unwrap_or(0);
    println!("[UPDATE] Размер файла: {} bytes", total_size);
    
    // Создаем файл
    let mut file = std::fs::File::create(&file_path)
        .map_err(|e| format!("Не удалось создать файл: {}", e))?;
    
    // Скачиваем по частям с прогрессом
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_percent: u64 = 0;
    
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Ошибка чтения данных: {}", e))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Ошибка записи: {}", e))?;
        
        downloaded += chunk.len() as u64;
        
        // Emit progress event every 1%
        if total_size > 0 {
            let percent = (downloaded * 100) / total_size;
            if percent != last_percent {
                last_percent = percent;
                let _ = app.emit("update-progress", serde_json::json!({
                    "percent": percent,
                    "downloaded": downloaded,
                    "total": total_size
                }));
            }
        }
    }
    
    // Flush file to ensure all data is written to disk
    file.flush()
        .map_err(|e| format!("Ошибка сброса буфера: {}", e))?;
    drop(file); // Explicitly close the file handle
    
    println!("[UPDATE] ✅ Скачивание завершено: {} байт", downloaded);
    
    Ok(file_path.to_string_lossy().to_string())
}

/// Запускает установщик и закрывает текущее приложение
#[tauri::command]
async fn install_update(app: tauri::AppHandle, installer_path: String) -> Result<(), String> {
    println!("[UPDATE] Запуск установщика: {}", installer_path);
    
    let path = std::path::Path::new(&installer_path);
    
    if !path.exists() {
        return Err(format!("Установщик не найден: {}", installer_path));
    }
    
    #[cfg(target_os = "windows")]
    {
        // Use ShellExecuteW with "runas" verb to auto-request UAC elevation
        // This avoids OS error 740 when NSIS installer requires admin rights
        use std::os::windows::ffi::OsStrExt;
        use std::ffi::OsStr;

        fn to_wide(s: &str) -> Vec<u16> {
            OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
        }

        let verb = to_wide("runas");
        let file = to_wide(&installer_path);
        // /UPDATE: установщик NSIS не удаляет данные и автозапуск, /P: без диалогов, /R: перезапустить приложение
        let params = to_wide("/P /R /UPDATE");
        let dir = to_wide("");

        let result = unsafe {
            // SW_SHOWNORMAL = 1
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                params.as_ptr(),
                dir.as_ptr(),
                1, // SW_SHOWNORMAL
            )
        };

        // ShellExecuteW returns > 32 on success
        if (result as isize) <= 32 {
            return Err(format!(
                "Ошибка запуска установщика (код {}). Попробуйте запустить AEZAKMI от имени администратора.",
                result as isize
            ));
        }
        
        println!("[UPDATE] ✅ Установщик запущен с повышением прав. Завершаем приложение...");
        
        // Spawn a background task to exit the app after the response is sent
        let app_handle = app.clone();
        tokio::spawn(async move {
            // Give time for the IPC response to reach the frontend
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
            app_handle.exit(0);
        });
        
        return Ok(());
    }
    
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Автообновление поддерживается только на Windows".to_string());
    }
}
/// Копирует директорию рекурсивно
#[tauri::command]
async fn copy_directory(src: String, dst: String) -> Result<(), String> {
    use std::path::Path;
    use std::fs;
    
    let src_path = Path::new(&src);
    let dst_path = Path::new(&dst);
    
    if !src_path.exists() {
        return Err(format!("Исходная директория не существует: {}", src));
    }
    
    // Создаём целевую директорию
    fs::create_dir_all(dst_path)
        .map_err(|e| format!("Ошибка создания директории {}: {}", dst, e))?;
    
    // Копируем рекурсивно
    copy_dir_recursive(src_path, dst_path)?;
    
    Ok(())
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    use std::fs;
    
    for entry in fs::read_dir(src).map_err(|e| format!("Ошибка чтения {:?}: {}", src, e))? {
        let entry = entry.map_err(|e| format!("Ошибка: {}", e))?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        
        if src_path.is_dir() {
            fs::create_dir_all(&dst_path)
                .map_err(|e| format!("Ошибка создания {:?}: {}", dst_path, e))?;
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("Ошибка копирования {:?}: {}", src_path, e))?;
        }
    }
    
    Ok(())
}

/// Записывает текст в файл
#[tauri::command]
async fn write_file(path: String, contents: String) -> Result<(), String> {
    use std::fs;
    use std::path::Path;
    
    let file_path = Path::new(&path);
    
    // Создаём родительские директории если нужно
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Ошибка создания директории: {}", e))?;
    }
    
    fs::write(file_path, contents)
        .map_err(|e| format!("Ошибка записи файла: {}", e))?;
    
    Ok(())
}

/// Проверяет установлен ли Node.js (bundled или системный)
#[tauri::command]
async fn check_node_installed(_app: tauri::AppHandle) -> Result<bool, String> {
    match get_node_exe() {
        Ok(node_path) => {
            let check = std::process::Command::new(&node_path).arg("--version").output();
            match check {
                Ok(output) if output.status.success() => {
                    let version = String::from_utf8_lossy(&output.stdout);
                    println!("[CHECK] Node.js найден: {} ({})", version.trim(), node_path.display());
                    Ok(true)
                }
                _ => {
                    println!("[CHECK] Node.js exe найден но не работает: {}", node_path.display());
                    Ok(false)
                }
            }
        }
        Err(e) => {
            println!("[CHECK] Node.js не найден: {}", e);
            Ok(false)
        }
    }
}

/// Проверяет установлены ли браузеры (Chromium в playwright-cache)
#[tauri::command]
async fn check_browsers_installed(_app: tauri::AppHandle) -> Result<bool, String> {
    match get_playwright_cache_dir() {
        Ok(cache_dir) => {
            if !cache_dir.exists() {
                println!("[CHECK] Директория кеша не существует: {}", cache_dir.display());
                return Ok(false);
            }
            
            // Получаем список требуемых компонентов
            let components = get_browser_components().unwrap_or_default();
            if components.is_empty() {
                // Fallback: проверяем хотя бы chromium-*
                let has_chromium = std::fs::read_dir(&cache_dir).ok()
                    .map(|entries| entries.filter_map(|e| e.ok())
                        .any(|e| e.file_name().to_string_lossy().starts_with("chromium-") && e.path().is_dir()))
                    .unwrap_or(false);
                return Ok(has_chromium);
            }
            
            // Проверяем ВСЕ компоненты
            for comp in &components {
                let comp_dir = cache_dir.join(&comp.dir_name);
                if !comp_dir.exists() || !comp_dir.is_dir() {
                    println!("[CHECK] ✗ Компонент '{}' НЕ найден: {}", comp.name, comp_dir.display());
                    return Ok(false);
                }
                // Проверяем executable
                if !comp.executable_check.is_empty() {
                    let mut exe_path = comp_dir.clone();
                    for part in &comp.executable_check {
                        exe_path = exe_path.join(part);
                    }
                    if !exe_path.exists() {
                        println!("[CHECK] ✗ Executable НЕ найден: {}", exe_path.display());
                        return Ok(false);
                    }
                    println!("[CHECK] ✓ {} -> {}", comp.name, exe_path.display());
                } else {
                    println!("[CHECK] ✓ {} директория есть: {}", comp.name, comp_dir.display());
                }
            }
            
            println!("[CHECK] ✓ Все {} компонентов установлены в {}", components.len(), cache_dir.display());
            Ok(true)
        }
        Err(e) => {
            println!("[CHECK] Ошибка получения пути к кешу: {}", e);
            Ok(false)
        }
    }
}

/// Скачивает и запускает установщик Node.js (фоллбэк если bundled нет)
#[tauri::command]
async fn download_and_run_nodejs_installer() -> Result<String, String> {
    // Сначала проверяем — может bundled node уже есть
    if let Ok(node_path) = get_node_exe() {
        let check = std::process::Command::new(&node_path).arg("--version").output();
        if let Ok(output) = check {
            if output.status.success() {
                let version = String::from_utf8_lossy(&output.stdout);
                return Ok(format!("Node.js уже установлен: {} ({})", version.trim(), node_path.display()));
            }
        }
    }
    
    // Bundled нет — скачиваем с сайта
    use std::io::Write;
    use futures_util::StreamExt;
    
    println!("[NODEJS] Скачиваем установщик Node.js...");
    
    let download_url = "https://nodejs.org/dist/v20.11.1/node-v20.11.1-x64.msi";
    
    let temp_dir = std::env::temp_dir();
    let installer_path = temp_dir.join("nodejs-setup.msi");
    
    let client = reqwest::Client::new();
    let response = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Ошибка скачивания: {}", e))?;
    
    if !response.status().is_success() {
        return Err(format!("HTTP ошибка: {}", response.status()));
    }
    
    let mut file = std::fs::File::create(&installer_path)
        .map_err(|e| format!("Невозможно создать файл: {}", e))?;
    
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Ошибка чтения: {}", e))?;
        file.write_all(&chunk).map_err(|e| format!("Ошибка записи: {}", e))?;
    }
    
    drop(file);
    
    println!("[NODEJS] Установщик скачан: {:?}", installer_path);
    
    let status = std::process::Command::new("msiexec")
        .arg("/i")
        .arg(&installer_path)
        .arg("/qb")
        .arg("ADDLOCAL=ALL")
        .status()
        .map_err(|e| format!("Ошибка запуска установщика: {}", e))?;
    
    let _ = std::fs::remove_file(&installer_path);
    
    if status.success() {
        Ok("Node.js успешно установлен!".to_string())
    } else {
        Err("Установка Node.js отменена или завершилась с ошибкой".to_string())
    }
}

/// Получает корректный путь к playwright-cache
/// В production — %LOCALAPPDATA%/AEZAKMI Pro/playwright-cache (права на запись!)
/// В dev — корень AEZAKMI-Portable-CLEAN/playwright-cache
fn get_playwright_cache_dir() -> Result<std::path::PathBuf, String> {
    use std::env;
    
    let current_exe = env::current_exe()
        .map_err(|e| format!("Не удалось получить путь к exe: {}", e))?;
    
    let exe_dir = current_exe
        .parent()
        .ok_or("Не удалось получить директорию exe")?;
    
    // Вариант 1: Development mode — ищем в корне AEZAKMI-Portable-CLEAN
    if let Some(dev_root) = exe_dir
        .parent()  // target
        .and_then(|p| p.parent())  // src-tauri
        .and_then(|p| p.parent())  // aezakmi
        .and_then(|p| p.parent())  // разработка
        .and_then(|p| p.parent())  // AEZAKMI-Portable-CLEAN
    {
        let dev_cache = dev_root.join("playwright-cache");
        if dev_cache.exists() {
            println!("[CACHE] Найден кеш для разработки: {}", dev_cache.display());
            return Ok(dev_cache);
        }
    }
    
    // Вариант 2: Production — %LOCALAPPDATA%/AEZAKMI Pro/playwright-cache
    // НЕ рядом с exe (Program Files — нет прав на запись)!
    if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
        let cache = std::path::PathBuf::from(&local_app_data)
            .join("AEZAKMI Pro")
            .join("playwright-cache");
        println!("[CACHE] Production путь: {}", cache.display());
        return Ok(cache);
    }
    
    // Вариант 3: fallback — домашняя папка пользователя
    if let Ok(user_profile) = env::var("USERPROFILE") {
        let cache = std::path::PathBuf::from(&user_profile)
            .join(".aezakmi")
            .join("playwright-cache");
        println!("[CACHE] Fallback путь: {}", cache.display());
        return Ok(cache);
    }
    
    // Вариант 4: крайний fallback — рядом с exe (может не иметь прав)
    let prod_cache = exe_dir.join("playwright-cache");
    println!("[CACHE] Крайний fallback: {}", prod_cache.display());
    Ok(prod_cache)
}

/// Устанавливает Chromium браузер через bundled playwright CLI
/// Компонент для скачивания (chromium, headless-shell, ...)
struct BrowserComponent {
    name: String,
    dir_name: String,
    download_urls: Vec<String>,
    executable_check: Vec<String>,
}

/// Читает chromium-info.json из ресурсов приложения.
/// Возвращает список компонентов для загрузки.
fn get_browser_components() -> Result<Vec<BrowserComponent>, String> {
    let mut info_paths = Vec::new();
    
    if let Ok(app_dir) = get_app_dir() {
        info_paths.push(app_dir.join("playwright").join("chromium-info.json"));
    }
    
    // Dev mode: ищем в src-tauri/playwright/ и выше
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                let p = parent.join("playwright").join("chromium-info.json");
                if p.exists() && !info_paths.contains(&p) {
                    info_paths.push(p);
                }
                let p2 = parent.join("src-tauri").join("playwright").join("chromium-info.json");
                if p2.exists() && !info_paths.contains(&p2) {
                    info_paths.push(p2);
                }
                dir = parent;
            }
        }
    }
    
    for path in &info_paths {
        if path.exists() {
            println!("[CHROMIUM_INFO] Читаем: {}", path.display());
            let content = std::fs::read_to_string(path)
                .map_err(|e| format!("Ошибка чтения {}: {}", path.display(), e))?;
            let json: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Ошибка парсинга chromium-info.json: {}", e))?;
            
            // Новый формат с components[]
            if let Some(components) = json.get("components").and_then(|v| v.as_array()) {
                let mut result = Vec::new();
                for comp in components {
                    let name = comp.get("name").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
                    let dir_name = comp.get("dirName").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let urls: Vec<String> = comp.get("downloadUrls").and_then(|v| v.as_array())
                        .unwrap_or(&Vec::new())
                        .iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect();
                    let exec_check: Vec<String> = comp.get("executableCheck").and_then(|v| v.as_array())
                        .unwrap_or(&Vec::new())
                        .iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect();
                    
                    if !dir_name.is_empty() && !urls.is_empty() {
                        result.push(BrowserComponent { name, dir_name, download_urls: urls, executable_check: exec_check });
                    }
                }
                println!("[CHROMIUM_INFO] Загружено компонентов: {}", result.len());
                return Ok(result);
            }
            
            // Старый формат (совместимость)
            let revision = json.get("revision").and_then(|v| v.as_str()).unwrap_or("1208").to_string();
            let browser_version = json.get("browserVersion").and_then(|v| v.as_str()).unwrap_or("145.0.7632.6").to_string();
            let urls: Vec<String> = json.get("downloadUrls").and_then(|v| v.as_array())
                .unwrap_or(&Vec::new())
                .iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect();
            
            let mut result = vec![BrowserComponent {
                name: "chromium".to_string(),
                dir_name: format!("chromium-{}", revision),
                download_urls: if urls.is_empty() { get_fallback_chromium_urls(&browser_version) } else { urls },
                executable_check: vec!["chrome-win64".to_string(), "chrome.exe".to_string()],
            }];
            // Добавить headless-shell
            result.push(BrowserComponent {
                name: "chromium-headless-shell".to_string(),
                dir_name: format!("chromium_headless_shell-{}", revision),
                download_urls: get_fallback_headless_urls(&browser_version),
                executable_check: vec!["chrome-headless-shell-win64".to_string(), "chrome-headless-shell.exe".to_string()],
            });
            return Ok(result);
        }
    }
    
    // Fallback: захардкоженные значения для Playwright 1.58.x
    println!("[CHROMIUM_INFO] Файл не найден, используем встроенные значения");
    Ok(vec![
        BrowserComponent {
            name: "chromium".to_string(),
            dir_name: "chromium-1208".to_string(),
            download_urls: get_fallback_chromium_urls("145.0.7632.6"),
            executable_check: vec!["chrome-win64".to_string(), "chrome.exe".to_string()],
        },
        BrowserComponent {
            name: "chromium-headless-shell".to_string(),
            dir_name: "chromium_headless_shell-1208".to_string(),
            download_urls: get_fallback_headless_urls("145.0.7632.6"),
            executable_check: vec!["chrome-headless-shell-win64".to_string(), "chrome-headless-shell.exe".to_string()],
        },
    ])
}

fn get_fallback_chromium_urls(version: &str) -> Vec<String> {
    vec![
        format!("https://cdn.playwright.dev/builds/cft/{}/win64/chrome-win64.zip", version),
        format!("https://storage.googleapis.com/chrome-for-testing-public/{}/win64/chrome-win64.zip", version),
    ]
}

fn get_fallback_headless_urls(version: &str) -> Vec<String> {
    vec![
        format!("https://cdn.playwright.dev/builds/cft/{}/win64/chrome-headless-shell-win64.zip", version),
        format!("https://storage.googleapis.com/chrome-for-testing-public/{}/win64/chrome-headless-shell-win64.zip", version),
    ]
}

/// Устанавливает ВСЕ компоненты Chromium: прямая загрузка zip (без npx/playwright CLI!)
#[tauri::command]
async fn install_playwright_browsers_cmd() -> Result<String, String> {
    use std::io::Write;
    use futures_util::StreamExt;
    
    println!("[BROWSERS] ========= Установка компонентов =========");
    
    // Получаем путь к playwright-cache
    let cache_dir = get_playwright_cache_dir()?;
    println!("[BROWSERS] Кеш: {}", cache_dir.display());
    
    // Создаём директорию кеша
    if !cache_dir.exists() {
        std::fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("Не удалось создать директорию кеша: {}", e))?;
        println!("[BROWSERS] Создана директория: {}", cache_dir.display());
    }
    
    // Читаем список компонентов
    let components = get_browser_components()?;
    println!("[BROWSERS] Компонентов для установки: {}", components.len());
    
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Ошибка HTTP клиента: {}", e))?;
    
    let mut installed_count = 0;
    let mut skipped_count = 0;
    
    for comp in &components {
        let dest_dir = cache_dir.join(&comp.dir_name);
        
        // Проверяем — может компонент уже установлен
        if dest_dir.exists() && !comp.executable_check.is_empty() {
            let mut exe_path = dest_dir.clone();
            for part in &comp.executable_check {
                exe_path = exe_path.join(part);
            }
            if exe_path.exists() {
                println!("[BROWSERS] ✓ {} уже установлен: {}", comp.name, exe_path.display());
                skipped_count += 1;
                continue;
            }
            // Директория есть, но exe нет — удаляем и скачиваем заново
            println!("[BROWSERS] Директория {} есть, но exe нет — переустановка", comp.dir_name);
            let _ = std::fs::remove_dir_all(&dest_dir);
        }
        
        println!("[BROWSERS] --- Установка: {} ---", comp.name);
        
        // Скачиваем zip во временный файл
        let temp_dir = std::env::temp_dir();
        let zip_filename = format!("aezakmi-{}.zip", comp.name.replace("-", "_"));
        let zip_path = temp_dir.join(&zip_filename);
        let _ = std::fs::remove_file(&zip_path);
        
        let mut download_ok = false;
        let mut last_error = String::new();
        
        for url in &comp.download_urls {
            println!("[BROWSERS] Скачивание: {}", url);
            
            let response = match client.get(url).send().await {
                Ok(r) => r,
                Err(e) => {
                    last_error = format!("{}: {}", url, e);
                    println!("[BROWSERS] Ошибка: {}", last_error);
                    continue;
                }
            };
            
            if !response.status().is_success() {
                last_error = format!("HTTP {} от {}", response.status(), url);
                println!("[BROWSERS] {}", last_error);
                continue;
            }
            
            let total_size = response.content_length().unwrap_or(0);
            println!("[BROWSERS] Размер: {:.1} MB", total_size as f64 / 1048576.0);
            
            let mut file = match std::fs::File::create(&zip_path) {
                Ok(f) => f,
                Err(e) => {
                    last_error = format!("Ошибка создания файла: {}", e);
                    continue;
                }
            };
            
            let mut stream = response.bytes_stream();
            let mut downloaded: u64 = 0;
            let mut write_error = false;
            
            while let Some(chunk_result) = stream.next().await {
                match chunk_result {
                    Ok(data) => {
                        if let Err(e) = file.write_all(&data) {
                            last_error = format!("Ошибка записи: {}", e);
                            write_error = true;
                            break;
                        }
                        downloaded += data.len() as u64;
                        if total_size > 0 && downloaded % (20 * 1024 * 1024) < data.len() as u64 {
                            println!("[BROWSERS] {}: {:.1} / {:.1} MB ({:.0}%)",
                                comp.name,
                                downloaded as f64 / 1048576.0,
                                total_size as f64 / 1048576.0,
                                downloaded as f64 / total_size as f64 * 100.0);
                        }
                    }
                    Err(e) => {
                        last_error = format!("Ошибка загрузки: {}", e);
                        write_error = true;
                        break;
                    }
                }
            }
            
            drop(file);
            
            if !write_error {
                println!("[BROWSERS] ✅ {} скачано: {:.1} MB", comp.name, downloaded as f64 / 1048576.0);
                download_ok = true;
                break;
            }
        }
        
        if !download_ok {
            let _ = std::fs::remove_file(&zip_path);
            return Err(format!("Не удалось скачать {}. Проверьте интернет. Детали: {}", comp.name, last_error));
        }
        
        // Создаём директорию компонента
        if dest_dir.exists() {
            let _ = std::fs::remove_dir_all(&dest_dir);
        }
        std::fs::create_dir_all(&dest_dir)
            .map_err(|e| format!("Не удалось создать {}: {}", dest_dir.display(), e))?;
        
        println!("[BROWSERS] Распаковка {} в: {}", comp.name, dest_dir.display());
        
        // Распаковываем через PowerShell
        let ps_script = format!(
            "Expand-Archive -Path '{}' -DestinationPath '{}' -Force",
            zip_path.display(),
            dest_dir.display()
        );
        
        let extract = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output()
            .map_err(|e| format!("Ошибка запуска PowerShell: {}", e))?;
        
        let _ = std::fs::remove_file(&zip_path);
        
        if !extract.status.success() {
            let stderr = String::from_utf8_lossy(&extract.stderr);
            let _ = std::fs::remove_dir_all(&dest_dir);
            return Err(format!("Ошибка распаковки {}: {}", comp.name, stderr.trim()));
        }
        
        // Проверяем executable
        if !comp.executable_check.is_empty() {
            let mut exe_path = dest_dir.clone();
            for part in &comp.executable_check {
                exe_path = exe_path.join(part);
            }
            if exe_path.exists() {
                println!("[BROWSERS] ✅ {} установлен: {}", comp.name, exe_path.display());
            } else {
                let contents: Vec<String> = std::fs::read_dir(&dest_dir).ok()
                    .map(|entries| entries.filter_map(|e| e.ok())
                        .map(|e| e.file_name().to_string_lossy().to_string())
                        .collect())
                    .unwrap_or_default();
                let _ = std::fs::remove_dir_all(&dest_dir);
                return Err(format!("Executable для {} не найден после распаковки. Содержимое: {:?}", comp.name, contents));
            }
        }
        
        installed_count += 1;
    }
    
    let msg = format!("Установлено: {}, пропущено (уже есть): {}", installed_count, skipped_count);
    println!("[BROWSERS] ✅ {}", msg);
    Ok(format!("Браузерные компоненты установлены! {}", msg))
}

/// Проверяет установлен ли Playwright (наличие пакета)
#[tauri::command]
async fn check_playwright_installed(_app: tauri::AppHandle) -> Result<bool, String> {
    // 1. AppData: %LOCALAPPDATA%/AEZAKMI Pro/playwright/modules/playwright-core
    if let Ok(modules) = get_modules_dir() {
        let pw_check = modules.join("playwright-core").join("package.json");
        if pw_check.exists() {
            println!("[CHECK] Playwright найден в AppData");
            return Ok(true);
        }
    }
    
    // 2. Bundled рядом с exe
    if let Ok(app_dir) = get_app_dir() {
        let pw_check = app_dir.join("playwright").join("modules").join("playwright-core").join("package.json");
        if pw_check.exists() {
            println!("[CHECK] Playwright найден (bundled/modules)");
            return Ok(true);
        }
    }
    
    // 3. Dev mode
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                let pw_dev = parent.join("playwright").join("node_modules").join("playwright-core").join("package.json");
                if pw_dev.exists() {
                    println!("[CHECK] Playwright найден (dev)");
                    return Ok(true);
                }
                dir = parent;
            }
        }
    }
    
    println!("[CHECK] Playwright не установлен");
    Ok(false)
}

/// Устанавливает Node.js runtime
#[tauri::command]
async fn install_node_runtime(_app: tauri::AppHandle) -> Result<(), String> {
    println!("[Runtime] Installing Node.js...");
    download_and_run_nodejs_installer().await?;
    Ok(())
}

/// Устанавливает Playwright runtime
#[tauri::command]
async fn install_playwright_runtime(_app: tauri::AppHandle) -> Result<(), String> {
    println!("[Runtime] Installing Playwright...");
    install_playwright_browsers_cmd().await?;
    Ok(())
}

// ==================== COOKIE BOT ====================

fn cookie_bot_processes() -> &'static Mutex<HashMap<String, u32>> {
    use std::sync::OnceLock;
    static INSTANCE: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();
    INSTANCE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Запускает Cookie Bot для профиля
#[tauri::command]
async fn start_cookie_bot(_app: tauri::AppHandle, profile_id: String, config_json: String) -> Result<String, String> {
    use std::process::Command;
    
    println!("[CookieBot] Starting for profile: {}", profile_id);
    
    let node_exe = get_node_exe()?;
    let app_dir = get_app_dir()?;
    let cache_dir = get_playwright_cache_dir().unwrap_or_else(|_| app_dir.join("playwright-cache"));
    let node_path_env = get_node_path();
    let enhanced_path = get_enhanced_path();
    
    // Ищем скрипт
    let mut script_path = app_dir.join("scripts").join("launch_playwright.cjs");
    if !script_path.exists() {
        // Dev mode
        if let Ok(exe) = std::env::current_exe() {
            let mut dir = exe.as_path();
            for _ in 0..6 {
                if let Some(parent) = dir.parent() {
                    let alt = parent.join("scripts").join("launch_playwright.cjs");
                    if alt.exists() {
                        script_path = alt;
                        break;
                    }
                    dir = parent;
                }
            }
        }
    }
    
    if !script_path.exists() {
        return Err("Скрипт запуска не найден. Переустановите приложение.".to_string());
    }
    
    // Создаём конфигурацию
    let temp_dir = std::env::temp_dir();
    let config_file = temp_dir.join("aezakmi_cookie_bot_config.json");
    std::fs::write(&config_file, &config_json)
        .map_err(|e| format!("Ошибка записи конфигурации: {}", e))?;
    
    let child = Command::new(&node_exe)
        .arg(&script_path)
        .arg("--cookie-bot")
        .arg("--config")
        .arg(&config_file)
        .arg("--profile-id")
        .arg(&profile_id)
        .env("PLAYWRIGHT_BROWSERS_PATH", &cache_dir)
        .env("NODE_PATH", &node_path_env)
        .env("PATH", &enhanced_path)
        .spawn()
        .map_err(|e| format!("Ошибка запуска Cookie Bot: {}", e))?;
    
    let pid = child.id();
    
    if let Ok(mut procs) = cookie_bot_processes().lock() {
        procs.insert(profile_id.clone(), pid);
    }
    
    println!("[CookieBot] Started with PID: {}", pid);
    Ok(format!("Cookie Bot запущен (PID: {})", pid))
}

/// Останавливает Cookie Bot для профиля
#[tauri::command]
async fn stop_cookie_bot(profile_id: String) -> Result<String, String> {
    println!("[CookieBot] Stopping for profile: {}", profile_id);
    
    let pid = {
        let mut procs = cookie_bot_processes().lock()
            .map_err(|_| "Lock error".to_string())?;
        procs.remove(&profile_id)
    };
    
    if let Some(pid) = pid {
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .output();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = std::process::Command::new("kill")
                .args(["-9", &pid.to_string()])
                .output();
        }
        Ok(format!("Cookie Bot остановлен (PID: {})", pid))
    } else {
        Ok("Cookie Bot не был запущен для этого профиля".to_string())
    }
}

/// Получает версию Playwright
#[tauri::command]
async fn get_playwright_version(_app: tauri::AppHandle) -> Result<String, String> {
    // Список путей для проверки
    let mut paths_to_check: Vec<std::path::PathBuf> = Vec::new();
    
    // 1. AppData
    if let Ok(modules) = get_modules_dir() {
        paths_to_check.push(modules.join("playwright-core").join("package.json"));
        paths_to_check.push(modules.join("playwright").join("package.json"));
    }
    
    // 2. Bundled
    if let Ok(app_dir) = get_app_dir() {
        paths_to_check.push(app_dir.join("playwright").join("modules").join("playwright-core").join("package.json"));
        paths_to_check.push(app_dir.join("playwright").join("modules").join("playwright").join("package.json"));
    }
    
    // 3. Dev mode
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.as_path();
        for _ in 0..6 {
            if let Some(parent) = dir.parent() {
                paths_to_check.push(parent.join("playwright").join("node_modules").join("playwright-core").join("package.json"));
                dir = parent;
            }
        }
    }
    
    for pj in &paths_to_check {
        if pj.exists() {
            if let Ok(content) = std::fs::read_to_string(pj) {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                    if let Some(version) = json.get("version").and_then(|v| v.as_str()) {
                        return Ok(format!("Version {}", version));
                    }
                }
            }
        }
    }
    
    Err("Playwright не установлен".to_string())
}

/// Обновляет Playwright runtime (перекачивает Chromium)
#[tauri::command]
async fn update_playwright_runtime(_app: tauri::AppHandle) -> Result<String, String> {
    println!("[Playwright] Updating runtime...");
    
    // Удаляем существующий кеш и скачиваем заново
    let cache_dir = get_playwright_cache_dir()?;
    if cache_dir.exists() {
        // Удаляем только chromium-* директории
        if let Ok(entries) = std::fs::read_dir(&cache_dir) {
            for entry in entries.filter_map(|e| e.ok()) {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with("chromium-") && entry.path().is_dir() {
                    let _ = std::fs::remove_dir_all(entry.path());
                    println!("[Playwright] Удалён: {}", name);
                }
            }
        }
    }
    
    // Скачиваем заново через прямую загрузку
    install_playwright_browsers_cmd().await?;
    Ok("Playwright обновлён".to_string())
}