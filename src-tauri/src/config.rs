use std::collections::{BTreeMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

const INI_FILE_NAME: &str = "Advanced-TMP-Editor.ini";

const VALID_LANGUAGES: &[&str] = &["en", "es", "de", "fr", "ru", "zh-hans", "zh-hant"];
const MAX_HOTKEYS: usize = 256;
const MAX_HOTKEY_KEY_LEN: usize = 64;
const MAX_HOTKEY_VALUE_LEN: usize = 64;
const MAX_LAST_USED: usize = 8;
const MAX_PINNED: usize = 256;
const MAX_CUSTOM_FOLDERS: usize = 512;
const MAX_CUSTOM_PALETTES: usize = 512;
const MAX_PALETTE_USAGE: usize = 2048;

pub const MIN_LOGICAL_WIDTH: f64 = 860.0;
pub const MIN_LOGICAL_HEIGHT: f64 = 560.0;
pub const DEFAULT_LOGICAL_WIDTH: f64 = 1240.0;
pub const DEFAULT_LOGICAL_HEIGHT: f64 = 760.0;
pub const DEFAULT_CHROME_HEIGHT_LOGICAL: f64 = 40.0;
pub const DEFAULT_CHROME_WIDTH_LOGICAL: f64 = 16.0;

static CONFIG_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static CONFIG_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

fn default_true() -> bool {
    true
}

fn default_language() -> String {
    "en".to_string()
}

fn default_startup_palette() -> String {
    "remember".to_string()
}

fn default_palette_format() -> String {
    "westwood6".to_string()
}

fn default_palette_colors() -> Vec<[u8; 3]> {
    vec![[0, 0, 0]; 256]
}

pub fn sanitize_language(raw: &str) -> String {
    let norm = raw.trim().to_ascii_lowercase();
    if VALID_LANGUAGES.contains(&norm.as_str()) {
        norm
    } else {
        "en".to_string()
    }
}

fn sanitize_ini_value(raw: &str) -> String {
    raw.replace('\r', " ").replace('\n', " ")
}

fn sanitize_startup_palette(raw: &str) -> String {
    let clean = sanitize_ini_value(raw).trim().to_string();
    if clean.is_empty() {
        "remember".to_string()
    } else {
        clean.chars().take(128).collect()
    }
}

fn sanitize_palette_format(raw: &str) -> String {
    if raw.trim().eq_ignore_ascii_case("jasc8") {
        "jasc8".to_string()
    } else {
        "westwood6".to_string()
    }
}

fn sanitize_palette_id(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .take(128)
        .collect();
    clean
}

fn is_valid_hotkey_key(key: &str) -> bool {
    let len = key.len();
    if len == 0 || len > MAX_HOTKEY_KEY_LEN {
        return false;
    }
    key.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn sanitize_hotkey_value(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_HOTKEY_VALUE_LEN)
        .collect();
    clean.trim().to_string()
}

fn sanitize_hotkeys_map(raw: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut clean = BTreeMap::new();
    for (k, v) in raw {
        let tk = k.trim();
        if !is_valid_hotkey_key(tk) {
            continue;
        }
        clean.insert(tk.to_string(), sanitize_hotkey_value(v));
        if clean.len() >= MAX_HOTKEYS {
            break;
        }
    }
    clean
}

fn sanitize_colors(colors: &[[u8; 3]]) -> Vec<[u8; 3]> {
    let mut out = vec![[0, 0, 0]; 256];
    for (idx, &rgb) in colors.iter().take(256).enumerate() {
        out[idx] = rgb;
    }
    out
}

fn parse_bool(val: &str, default_val: bool) -> bool {
    match val.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" | "on" => true,
        "false" | "0" | "no" | "off" => false,
        _ => default_val,
    }
}

fn encode_path_segment(seg: &str) -> String {
    let single_line = sanitize_ini_value(seg);
    let mut out = String::with_capacity(single_line.len());
    for ch in single_line.chars() {
        match ch {
            '%' => out.push_str("%25"),
            '/' => out.push_str("%2F"),
            _ => out.push(ch),
        }
    }
    out
}

fn decode_path_segment(seg: &str) -> String {
    let bytes = seg.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let b1 = bytes[i + 1];
            let b2 = bytes[i + 2];
            if b1 == b'2' && b2 == b'5' {
                out.push(b'%');
                i += 3;
                continue;
            }
            if b1 == b'2' && (b2 == b'F' || b2 == b'f') {
                out.push(b'/');
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn encode_path_segments(segments: &[String]) -> String {
    segments
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(encode_path_segment)
        .collect::<Vec<_>>()
        .join("/")
}

pub fn decode_path_segments(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    trimmed
        .split('/')
        .map(decode_path_segment)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn parse_rgb_triplet(raw: &str) -> Option<[u8; 3]> {
    let mut parts = raw.split(',');
    let r_str = parts.next()?.trim();
    let g_str = parts.next()?.trim();
    let b_str = parts.next()?.trim();
    if parts.next().is_some() {
        return None;
    }
    let r = r_str.parse::<i32>().ok()?.clamp(0, 255) as u8;
    let g = g_str.parse::<i32>().ok()?.clamp(0, 255) as u8;
    let b = b_str.parse::<i32>().ok()?.clamp(0, 255) as u8;
    Some([r, g, b])
}

/// Converts a 768-byte Westwood 6-bit VGA palette buffer into 256 8-bit RGB triplets.
#[allow(dead_code)]
pub fn rgb8_from_westwood6(bytes: &[u8]) -> Option<Vec<[u8; 3]>> {
    if bytes.len() != 768 {
        return None;
    }
    let mut out = Vec::with_capacity(256);
    for i in 0..256 {
        let r6 = bytes[i * 3].min(63);
        let g6 = bytes[i * 3 + 1].min(63);
        let b6 = bytes[i * 3 + 2].min(63);
        out.push([
            (r6 << 2) | (r6 >> 4),
            (g6 << 2) | (g6 >> 4),
            (b6 << 2) | (b6 >> 4),
        ]);
    }
    Some(out)
}

/// Reconstructs a 768-byte Westwood 6-bit VGA palette buffer from 256 8-bit RGB triplets.
#[allow(dead_code)]
pub fn westwood6_from_rgb8(colors: &[[u8; 3]]) -> Vec<u8> {
    let mut out = vec![0u8; 768];
    for (i, &[r, g, b]) in colors.iter().take(256).enumerate() {
        out[i * 3] = r >> 2;
        out[i * 3 + 1] = g >> 2;
        out[i * 3 + 2] = b >> 2;
    }
    out
}

/// Parses a JASC-PAL text buffer into 256 8-bit RGB triplets.
#[allow(dead_code)]
pub fn rgb8_from_jasc8(text: &str) -> Option<Vec<[u8; 3]>> {
    if !text.starts_with("JASC-PAL") {
        return None;
    }
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let mut out = vec![[0u8; 3]; 256];
    let mut idx = 0usize;
    for line in lines.iter().skip(3) {
        if idx >= 256 {
            break;
        }
        let mut parts = line.split_whitespace();
        let (Some(rs), Some(gs), Some(bs)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        if let (Ok(r), Ok(g), Ok(b)) = (rs.parse::<i32>(), gs.parse::<i32>(), bs.parse::<i32>()) {
            out[idx] = [
                r.clamp(0, 255) as u8,
                g.clamp(0, 255) as u8,
                b.clamp(0, 255) as u8,
            ];
            idx += 1;
        }
    }
    Some(out)
}

/// Reconstructs a JASC-PAL text buffer from 256 8-bit RGB triplets.
#[allow(dead_code)]
pub fn jasc8_from_rgb8(colors: &[[u8; 3]]) -> String {
    let mut out = String::with_capacity(4096);
    out.push_str("JASC-PAL\r\n0100\r\n256\r\n");
    for i in 0..256 {
        let [r, g, b] = colors.get(i).copied().unwrap_or([0, 0, 0]);
        out.push_str(&format!("{} {} {}\r\n", r, g, b));
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneralConfig {
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_startup_palette")]
    pub startup_palette: String,
    #[serde(default)]
    pub show_grid: bool,
    #[serde(default)]
    pub show_game_grid: bool,
    #[serde(
        default = "default_true",
        rename = "showCnCReloaded",
        alias = "showCncReloaded"
    )]
    pub show_cnc_reloaded: bool,
    #[serde(default)]
    pub last_native_directory: String,
}

impl Default for GeneralConfig {
    fn default() -> Self {
        Self {
            language: "en".to_string(),
            startup_palette: "remember".to_string(),
            show_grid: false,
            show_game_grid: false,
            show_cnc_reloaded: true,
            last_native_directory: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatesConfig {
    #[serde(default = "default_true")]
    pub check_on_startup: bool,
    #[serde(default)]
    pub skipped_version: String,
    #[serde(default)]
    pub last_check_ts: u64,
}

impl Default for UpdatesConfig {
    fn default() -> Self {
        Self {
            check_on_startup: true,
            skipped_version: String::new(),
            last_check_ts: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaletteLastUsedEntry {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPaletteEntry {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: Vec<String>,
    #[serde(default = "default_palette_format")]
    pub format: String,
    #[serde(default = "default_palette_colors")]
    pub colors: Vec<[u8; 3]>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaletteLibraryConfig {
    #[serde(default)]
    pub pinned: Vec<String>,
    #[serde(default)]
    pub last_used: Vec<PaletteLastUsedEntry>,
    #[serde(default)]
    pub usage_count: BTreeMap<String, u32>,
    #[serde(default)]
    pub custom_folders: Vec<Vec<String>>,
    #[serde(default)]
    pub custom_palettes: Vec<CustomPaletteEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub config_path: String,
    #[serde(default = "default_true")]
    pub is_portable: bool,
    #[serde(default)]
    pub general: GeneralConfig,
    #[serde(default)]
    pub window: Option<WindowGeometry>,
    #[serde(default)]
    pub updates: UpdatesConfig,
    #[serde(default)]
    pub hotkeys: BTreeMap<String, String>,
    #[serde(default)]
    pub palette_library: PaletteLibraryConfig,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            config_path: String::new(),
            is_portable: true,
            general: GeneralConfig::default(),
            window: None,
            updates: UpdatesConfig::default(),
            hotkeys: BTreeMap::new(),
            palette_library: PaletteLibraryConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

pub fn rect_intersection_area(
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
    bx: i32,
    by: i32,
    bw: u32,
    bh: u32,
) -> i64 {
    let x1 = (ax as i64).max(bx as i64);
    let y1 = (ay as i64).max(by as i64);
    let x2 = (ax as i64 + aw as i64).min(bx as i64 + bw as i64);
    let y2 = (ay as i64 + ah as i64).min(by as i64 + bh as i64);
    (x2 - x1).max(0) * (y2 - y1).max(0)
}

/// Computes a safe physical window geometry clamped strictly inside the chosen monitor work area.
pub fn compute_clamped_window_geometry(
    saved: Option<&WindowGeometry>,
    monitors: &[MonitorRect],
    primary: Option<MonitorRect>,
    measured_frame_w: u32,
    measured_frame_h: u32,
) -> Option<WindowGeometry> {
    let chosen = if let Some(sw) = saved {
        monitors
            .iter()
            .copied()
            .filter_map(|m| {
                let area = rect_intersection_area(
                    sw.x, sw.y, sw.width, sw.height, m.x, m.y, m.width, m.height,
                );
                if area > 0 {
                    Some((area, m))
                } else {
                    None
                }
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, m)| m)
            .or(primary)
            .or_else(|| monitors.first().copied())?
    } else {
        primary.or_else(|| monitors.first().copied())?
    };

    if chosen.width == 0 || chosen.height == 0 {
        return None;
    }

    let scale = chosen.scale_factor.max(1.0);
    let chrome_w = measured_frame_w
        .max((DEFAULT_CHROME_WIDTH_LOGICAL * scale).round() as u32)
        .min(chosen.width.saturating_sub(1));
    let chrome_h = measured_frame_h
        .max((DEFAULT_CHROME_HEIGHT_LOGICAL * scale).round() as u32)
        .min(chosen.height.saturating_sub(1));

    let max_inner_w = chosen.width.saturating_sub(chrome_w).max(1);
    let max_inner_h = chosen.height.saturating_sub(chrome_h).max(1);
    let min_phys_w = ((MIN_LOGICAL_WIDTH * scale).round() as u32)
        .min(max_inner_w)
        .max(1);
    let min_phys_h = ((MIN_LOGICAL_HEIGHT * scale).round() as u32)
        .min(max_inner_h)
        .max(1);

    if let Some(sw) = saved {
        let w = sw.width.clamp(min_phys_w, max_inner_w);
        let h = sw.height.clamp(min_phys_h, max_inner_h);
        let outer_w = w.saturating_add(chrome_w).min(chosen.width);
        let outer_h = h.saturating_add(chrome_h).min(chosen.height);
        let max_x = chosen.x + (chosen.width.saturating_sub(outer_w) as i32);
        let max_y = chosen.y + (chosen.height.saturating_sub(outer_h) as i32);
        let x = sw.x.clamp(chosen.x, max_x.max(chosen.x));
        let y = sw.y.clamp(chosen.y, max_y.max(chosen.y));
        Some(WindowGeometry {
            x,
            y,
            width: w,
            height: h,
            maximized: sw.maximized,
        })
    } else {
        let desired_w = (DEFAULT_LOGICAL_WIDTH * scale).round() as u32;
        let desired_h = (DEFAULT_LOGICAL_HEIGHT * scale).round() as u32;
        let w = desired_w.clamp(min_phys_w, max_inner_w);
        let h = desired_h.clamp(min_phys_h, max_inner_h);
        let outer_w = w.saturating_add(chrome_w).min(chosen.width);
        let outer_h = h.saturating_add(chrome_h).min(chosen.height);
        let x = chosen.x + ((chosen.width.saturating_sub(outer_w)) / 2) as i32;
        let y = chosen.y + ((chosen.height.saturating_sub(outer_h)) / 2) as i32;
        Some(WindowGeometry {
            x,
            y,
            width: w,
            height: h,
            maximized: false,
        })
    }
}

pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{}", rest));
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

fn dir_is_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".ate-write-test.{}", std::process::id()));
    match OpenOptions::new().create(true).write(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn file_is_writable(path: &Path) -> bool {
    OpenOptions::new().append(true).open(path).is_ok()
}

fn fallback_config_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata)
                    .join("FS-21")
                    .join("Advanced-TMP-Editor")
                    .join(INI_FILE_NAME);
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            if !profile.trim().is_empty() {
                return PathBuf::from(profile)
                    .join("AppData")
                    .join("Roaming")
                    .join("FS-21")
                    .join("Advanced-TMP-Editor")
                    .join(INI_FILE_NAME);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg)
                    .join("FS-21")
                    .join("Advanced-TMP-Editor")
                    .join(INI_FILE_NAME);
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.trim().is_empty() {
                return PathBuf::from(home)
                    .join(".config")
                    .join("FS-21")
                    .join("Advanced-TMP-Editor")
                    .join(INI_FILE_NAME);
            }
        }
    }

    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join(INI_FILE_NAME)
}

/// Resolves the INI path and portable flag.
/// Portable default: `<exe_dir>/Advanced-TMP-Editor.ini` when writable.
/// Fallback: `%APPDATA%\FS-21\Advanced-TMP-Editor\Advanced-TMP-Editor.ini` (or XDG on Unix).
pub fn resolve_config_location() -> (PathBuf, bool) {
    if let Ok(exe_path) = std::env::current_exe() {
        let clean_exe = strip_verbatim_prefix(&exe_path);
        if let Some(exe_dir) = clean_exe.parent() {
            let portable_ini = exe_dir.join(INI_FILE_NAME);
            if portable_ini.exists() {
                if file_is_writable(&portable_ini) {
                    return (portable_ini, true);
                }
            } else if dir_is_writable(exe_dir) {
                return (portable_ini, true);
            }
        }
    }

    let fb = strip_verbatim_prefix(&fallback_config_path());
    (fb, false)
}

fn sanitize_config(config: &mut AppConfig) {
    config.general.language = sanitize_language(&config.general.language);
    config.general.startup_palette = sanitize_startup_palette(&config.general.startup_palette);
    config.general.last_native_directory =
        sanitize_ini_value(config.general.last_native_directory.trim());

    if let Some(ref w) = config.window {
        if w.width == 0 || w.height == 0 {
            config.window = None;
        }
    }

    config.updates.skipped_version = sanitize_ini_value(config.updates.skipped_version.trim())
        .chars()
        .take(64)
        .collect();

    config.hotkeys = sanitize_hotkeys_map(&config.hotkeys);

    // Pinned palette IDs (deduplicated, preserving order)
    let mut seen_pinned = HashSet::new();
    let mut clean_pinned = Vec::new();
    for raw_id in &config.palette_library.pinned {
        let id = sanitize_palette_id(raw_id);
        if !id.is_empty() && seen_pinned.insert(id.clone()) {
            clean_pinned.push(id);
            if clean_pinned.len() >= MAX_PINNED {
                break;
            }
        }
    }
    config.palette_library.pinned = clean_pinned;

    // Recently used palettes (deduplicated by ID, preserving recency order)
    let mut seen_last = HashSet::new();
    let mut clean_last = Vec::new();
    for entry in &config.palette_library.last_used {
        let id = sanitize_palette_id(&entry.id);
        if id.is_empty() || !seen_last.insert(id.clone()) {
            continue;
        }
        let name = sanitize_ini_value(entry.name.trim());
        let path: Vec<String> = entry
            .path
            .iter()
            .map(|s| sanitize_ini_value(s.trim()))
            .filter(|s| !s.is_empty())
            .collect();
        clean_last.push(PaletteLastUsedEntry { id, name, path });
        if clean_last.len() >= MAX_LAST_USED {
            break;
        }
    }
    config.palette_library.last_used = clean_last;

    // Usage count map
    let mut clean_usage = BTreeMap::new();
    for (k, &v) in &config.palette_library.usage_count {
        let id = sanitize_palette_id(k);
        if !id.is_empty() && v > 0 {
            clean_usage.insert(id, v);
            if clean_usage.len() >= MAX_PALETTE_USAGE {
                break;
            }
        }
    }
    config.palette_library.usage_count = clean_usage;

    // Custom folders (preserving order, deduplicated by exact encoded path)
    let mut seen_folders = HashSet::new();
    let mut clean_folders = Vec::new();
    for segs in &config.palette_library.custom_folders {
        let clean_segs: Vec<String> = segs
            .iter()
            .map(|s| sanitize_ini_value(s.trim()))
            .filter(|s| !s.is_empty())
            .collect();
        if clean_segs.is_empty() {
            continue;
        }
        let encoded = encode_path_segments(&clean_segs);
        if seen_folders.insert(encoded) {
            clean_folders.push(clean_segs);
            if clean_folders.len() >= MAX_CUSTOM_FOLDERS {
                break;
            }
        }
    }
    config.palette_library.custom_folders = clean_folders;

    // Custom palettes (preserving order, deduplicated by ID)
    let mut seen_pals = HashSet::new();
    let mut clean_pals = Vec::new();
    for pal in &config.palette_library.custom_palettes {
        let id = sanitize_palette_id(&pal.id);
        if id.is_empty() || !seen_pals.insert(id.clone()) {
            continue;
        }
        let raw_name = sanitize_ini_value(pal.name.trim());
        let name = if raw_name.is_empty() {
            id.clone()
        } else {
            raw_name
        };
        let path: Vec<String> = pal
            .path
            .iter()
            .map(|s| sanitize_ini_value(s.trim()))
            .filter(|s| !s.is_empty())
            .collect();
        let format = sanitize_palette_format(&pal.format);
        let colors = sanitize_colors(&pal.colors);
        clean_pals.push(CustomPaletteEntry {
            id,
            name,
            path,
            format,
            colors,
        });
        if clean_pals.len() >= MAX_CUSTOM_PALETTES {
            break;
        }
    }
    config.palette_library.custom_palettes = clean_pals;
}

pub fn serialize_ini(config: &AppConfig) -> String {
    let mut clean = config.clone();
    sanitize_config(&mut clean);

    let mut out = String::with_capacity(2048);
    out.push_str("; Advanced TMP Editor Configuration (FS-21)\n");
    out.push_str("; UTF-8 INI format — safe to edit manually while closed.\n\n");

    out.push_str("[General]\n");
    out.push_str(&format!("Language={}\n", clean.general.language));
    out.push_str(&format!("StartupPalette={}\n", clean.general.startup_palette));
    out.push_str(&format!("ShowGrid={}\n", clean.general.show_grid));
    out.push_str(&format!("ShowGameGrid={}\n", clean.general.show_game_grid));
    out.push_str(&format!(
        "ShowCnCReloaded={}\n",
        clean.general.show_cnc_reloaded
    ));
    out.push_str(&format!(
        "LastNativeDirectory={}\n",
        clean.general.last_native_directory
    ));

    if let Some(ref win) = clean.window {
        out.push_str("\n[Window]\n");
        out.push_str(&format!("X={}\n", win.x));
        out.push_str(&format!("Y={}\n", win.y));
        out.push_str(&format!("Width={}\n", win.width));
        out.push_str(&format!("Height={}\n", win.height));
        out.push_str(&format!("Maximized={}\n", win.maximized));
    }

    out.push_str("\n[Updates]\n");
    out.push_str(&format!(
        "CheckOnStartup={}\n",
        clean.updates.check_on_startup
    ));
    out.push_str(&format!("SkippedVersion={}\n", clean.updates.skipped_version));
    out.push_str(&format!("LastCheckTs={}\n", clean.updates.last_check_ts));

    out.push_str("\n[Hotkeys]\n");
    for (action_id, combo) in &clean.hotkeys {
        out.push_str(&format!("{}={}\n", action_id, combo));
    }

    out.push_str("\n[PaletteLibrary]\n");
    out.push_str(&format!(
        "Pinned={}\n",
        clean.palette_library.pinned.join(",")
    ));

    for (idx, entry) in clean.palette_library.last_used.iter().enumerate() {
        out.push_str(&format!("\n[PaletteLastUsed.{}]\n", idx));
        out.push_str(&format!("Id={}\n", entry.id));
        out.push_str(&format!("Name={}\n", entry.name));
        out.push_str(&format!("Path={}\n", encode_path_segments(&entry.path)));
    }

    out.push_str("\n[PaletteUsage]\n");
    for (pal_id, count) in &clean.palette_library.usage_count {
        out.push_str(&format!("{}={}\n", pal_id, count));
    }

    out.push_str("\n[CustomPaletteFolders]\n");
    for (idx, segs) in clean.palette_library.custom_folders.iter().enumerate() {
        out.push_str(&format!("{}={}\n", idx, encode_path_segments(segs)));
    }

    out.push_str("\n[CustomPalettes]\n");
    for (idx, pal) in clean.palette_library.custom_palettes.iter().enumerate() {
        out.push_str(&format!("{}={}\n", idx, pal.id));
    }

    for pal in &clean.palette_library.custom_palettes {
        out.push_str(&format!("\n[CustomPalette.{}]\n", pal.id));
        out.push_str(&format!("Name={}\n", pal.name));
        out.push_str(&format!("Path={}\n", encode_path_segments(&pal.path)));
        out.push_str(&format!("Format={}\n", pal.format));
        for (i, &[r, g, b]) in pal.colors.iter().take(256).enumerate() {
            out.push_str(&format!("{}={},{},{}\n", i, r, g, b));
        }
    }

    out
}

pub fn parse_ini(content: &str, config_path: String, is_portable: bool) -> AppConfig {
    let mut cfg = AppConfig {
        config_path,
        is_portable,
        ..AppConfig::default()
    };

    let mut sections: Vec<(String, Vec<(String, String)>)> = Vec::new();
    let mut current_section: Option<usize> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim_start_matches('\u{feff}').trim();
        if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') && line.len() >= 2 {
            let name = line[1..line.len() - 1].trim().to_string();
            sections.push((name, Vec::new()));
            current_section = Some(sections.len() - 1);
            continue;
        }
        if let Some(sec_idx) = current_section {
            if let Some((k, v)) = line.split_once('=') {
                sections[sec_idx]
                    .1
                    .push((k.trim().to_string(), v.trim().to_string()));
            }
        }
    }

    let mut win_x: Option<i32> = None;
    let mut win_y: Option<i32> = None;
    let mut win_w: Option<u32> = None;
    let mut win_h: Option<u32> = None;
    let mut win_max: bool = false;

    let mut pinned_indexed: Vec<(usize, String)> = Vec::new();
    let mut last_used_indexed: Vec<(usize, PaletteLastUsedEntry)> = Vec::new();
    let mut folders_indexed: Vec<(usize, Vec<String>)> = Vec::new();
    let mut custom_pal_order: Vec<(usize, String)> = Vec::new();
    let mut custom_pal_sections: Vec<(String, CustomPaletteEntry)> = Vec::new();

    for (sec_name, pairs) in sections {
        match sec_name.as_str() {
            "General" => {
                for (k, v) in pairs {
                    match k.as_str() {
                        "Language" => cfg.general.language = sanitize_language(&v),
                        "StartupPalette" => {
                            cfg.general.startup_palette = sanitize_startup_palette(&v)
                        }
                        "ShowGrid" => cfg.general.show_grid = parse_bool(&v, false),
                        "ShowGameGrid" => cfg.general.show_game_grid = parse_bool(&v, false),
                        "ShowCnCReloaded" => {
                            cfg.general.show_cnc_reloaded = parse_bool(&v, true)
                        }
                        "LastNativeDirectory" => {
                            cfg.general.last_native_directory = sanitize_ini_value(&v)
                        }
                        _ => {}
                    }
                }
            }
            "Window" => {
                for (k, v) in pairs {
                    match k.as_str() {
                        "X" => win_x = v.parse::<i32>().ok(),
                        "Y" => win_y = v.parse::<i32>().ok(),
                        "Width" => win_w = v.parse::<u32>().ok().filter(|&n| n > 0),
                        "Height" => win_h = v.parse::<u32>().ok().filter(|&n| n > 0),
                        "Maximized" => win_max = parse_bool(&v, false),
                        _ => {}
                    }
                }
            }
            "Updates" => {
                for (k, v) in pairs {
                    match k.as_str() {
                        "CheckOnStartup" => cfg.updates.check_on_startup = parse_bool(&v, true),
                        "SkippedVersion" => {
                            cfg.updates.skipped_version = sanitize_ini_value(&v)
                                .chars()
                                .take(64)
                                .collect();
                        }
                        "LastCheckTs" => {
                            if let Ok(ts) = v.parse::<u64>() {
                                cfg.updates.last_check_ts = ts;
                            }
                        }
                        _ => {}
                    }
                }
            }
            "Hotkeys" => {
                for (k, v) in pairs {
                    if is_valid_hotkey_key(&k) {
                        cfg.hotkeys.insert(k, sanitize_hotkey_value(&v));
                    }
                }
            }
            "PaletteLibrary" => {
                for (k, v) in pairs {
                    if k == "Pinned" {
                        for part in v.split(',') {
                            let id = sanitize_palette_id(part);
                            if !id.is_empty() {
                                cfg.palette_library.pinned.push(id);
                            }
                        }
                    } else if let Some(idx_str) = k.strip_prefix("Pinned.") {
                        if let Ok(idx) = idx_str.parse::<usize>() {
                            let id = sanitize_palette_id(&v);
                            if !id.is_empty() {
                                pinned_indexed.push((idx, id));
                            }
                        }
                    } else if let Some(idx_str) = k.strip_prefix("LastUsed.") {
                        if let Ok(idx) = idx_str.parse::<usize>() {
                            let parts: Vec<&str> = v.splitn(3, '|').collect();
                            if !parts.is_empty() {
                                let id = sanitize_palette_id(parts[0]);
                                if !id.is_empty() {
                                    let name = parts
                                        .get(1)
                                        .map(|s| sanitize_ini_value(s.trim()))
                                        .unwrap_or_default();
                                    let path = parts
                                        .get(2)
                                        .map(|s| decode_path_segments(s))
                                        .unwrap_or_default();
                                    last_used_indexed
                                        .push((idx, PaletteLastUsedEntry { id, name, path }));
                                }
                            }
                        }
                    }
                }
            }
            "PaletteUsage" => {
                for (k, v) in pairs {
                    let id = sanitize_palette_id(&k);
                    if !id.is_empty() {
                        if let Ok(count) = v.parse::<u32>() {
                            if count > 0 {
                                cfg.palette_library.usage_count.insert(id, count);
                            }
                        }
                    }
                }
            }
            "CustomPaletteFolders" => {
                for (k, v) in pairs {
                    if let Ok(idx) = k.parse::<usize>() {
                        let segs = decode_path_segments(&v);
                        if !segs.is_empty() {
                            folders_indexed.push((idx, segs));
                        }
                    }
                }
            }
            "CustomPalettes" => {
                for (k, v) in pairs {
                    if let Ok(idx) = k.parse::<usize>() {
                        let id = sanitize_palette_id(&v);
                        if !id.is_empty() {
                            custom_pal_order.push((idx, id));
                        }
                    }
                }
            }
            other => {
                if let Some(idx_str) = other.strip_prefix("PaletteLastUsed.") {
                    if let Ok(idx) = idx_str.parse::<usize>() {
                        let mut id = String::new();
                        let mut name = String::new();
                        let mut path = Vec::new();
                        for (k, v) in pairs {
                            match k.as_str() {
                                "Id" => id = sanitize_palette_id(&v),
                                "Name" => name = sanitize_ini_value(&v),
                                "Path" => path = decode_path_segments(&v),
                                _ => {}
                            }
                        }
                        if !id.is_empty() {
                            last_used_indexed.push((idx, PaletteLastUsedEntry { id, name, path }));
                        }
                    }
                } else if let Some(raw_id) = other.strip_prefix("CustomPalette.") {
                    let id = sanitize_palette_id(raw_id);
                    if !id.is_empty() {
                        let mut name = String::new();
                        let mut path = Vec::new();
                        let mut format = default_palette_format();
                        let mut colors = default_palette_colors();
                        for (k, v) in pairs {
                            match k.as_str() {
                                "Name" => name = sanitize_ini_value(&v),
                                "Path" => path = decode_path_segments(&v),
                                "Format" => format = sanitize_palette_format(&v),
                                num_key => {
                                    if let Ok(idx) = num_key.parse::<usize>() {
                                        if idx < 256 {
                                            if let Some(rgb) = parse_rgb_triplet(&v) {
                                                colors[idx] = rgb;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if name.is_empty() {
                            name = id.clone();
                        }
                        custom_pal_sections.push((
                            id.clone(),
                            CustomPaletteEntry {
                                id,
                                name,
                                path,
                                format,
                                colors,
                            },
                        ));
                    }
                }
            }
        }
    }

    if let (Some(x), Some(y), Some(width), Some(height)) = (win_x, win_y, win_w, win_h) {
        cfg.window = Some(WindowGeometry {
            x,
            y,
            width,
            height,
            maximized: win_max,
        });
    }

    if !pinned_indexed.is_empty() {
        pinned_indexed.sort_by_key(|(idx, _)| *idx);
        for (_, id) in pinned_indexed {
            cfg.palette_library.pinned.push(id);
        }
    }

    last_used_indexed.sort_by_key(|(idx, _)| *idx);
    cfg.palette_library.last_used = last_used_indexed.into_iter().map(|(_, e)| e).collect();

    folders_indexed.sort_by_key(|(idx, _)| *idx);
    cfg.palette_library.custom_folders = folders_indexed.into_iter().map(|(_, s)| s).collect();

    // Order custom palettes according to [CustomPalettes], then append any extra hand-edited [CustomPalette.<id>] sections.
    custom_pal_order.sort_by_key(|(idx, _)| *idx);
    let mut by_id: BTreeMap<String, CustomPaletteEntry> = BTreeMap::new();
    let mut section_order: Vec<String> = Vec::new();
    for (id, entry) in custom_pal_sections {
        if !by_id.contains_key(&id) {
            section_order.push(id.clone());
        }
        by_id.insert(id, entry);
    }

    let mut ordered_pals = Vec::new();
    for (_, id) in custom_pal_order {
        if let Some(entry) = by_id.remove(&id) {
            ordered_pals.push(entry);
        }
    }
    for id in section_order {
        if let Some(entry) = by_id.remove(&id) {
            ordered_pals.push(entry);
        }
    }
    cfg.palette_library.custom_palettes = ordered_pals;

    sanitize_config(&mut cfg);
    cfg
}

fn write_config_atomic_locked(
    path: &Path,
    is_portable: bool,
    config: &mut AppConfig,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {}", e))?;
    }

    config.config_path = path.to_string_lossy().to_string();
    config.is_portable = is_portable;
    sanitize_config(config);

    let ini_text = serialize_ini(config);
    let seq = CONFIG_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = path.with_extension(format!("ini.tmp.{}.{}", std::process::id(), seq));

    {
        let mut f =
            fs::File::create(&tmp_path).map_err(|e| format!("Failed to create temp INI: {}", e))?;
        f.write_all(ini_text.as_bytes())
            .map_err(|e| format!("Failed to write temp INI: {}", e))?;
        f.sync_all()
            .map_err(|e| format!("Failed to sync temp INI: {}", e))?;
    }

    if fs::rename(&tmp_path, path).is_err() {
        let mut last_err = None;
        for attempt in 0..3u8 {
            if attempt > 0 {
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
            if path.exists() {
                let _ = fs::remove_file(path);
            }
            match fs::rename(&tmp_path, path) {
                Ok(()) => {
                    last_err = None;
                    break;
                }
                Err(e) => last_err = Some(e),
            }
        }
        if let Some(e) = last_err {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed to replace INI file: {}", e));
        }
    }

    Ok(())
}

fn load_or_create_config_at_locked(path: &Path, is_portable: bool) -> AppConfig {
    let path_str = path.to_string_lossy().to_string();
    if path.exists() {
        if let Ok(content) = fs::read_to_string(path) {
            return parse_ini(&content, path_str, is_portable);
        }
        return AppConfig {
            config_path: path_str,
            is_portable,
            ..AppConfig::default()
        };
    }

    let mut default_cfg = AppConfig {
        config_path: path_str,
        is_portable,
        ..AppConfig::default()
    };
    let _ = write_config_atomic_locked(path, is_portable, &mut default_cfg);
    default_cfg
}

/// Loads `Advanced-TMP-Editor.ini`, creating it immediately with clean defaults if absent.
pub fn load_or_create_config() -> AppConfig {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (path, is_portable) = resolve_config_location();
    load_or_create_config_at_locked(&path, is_portable)
}

/// Loads `Advanced-TMP-Editor.ini`, returning defaults if absent or unreadable.
pub fn load_config() -> AppConfig {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (path, is_portable) = resolve_config_location();
    let path_str = path.to_string_lossy().to_string();
    match fs::read_to_string(&path) {
        Ok(content) => parse_ini(&content, path_str, is_portable),
        Err(_) => AppConfig {
            config_path: path_str,
            is_portable,
            ..AppConfig::default()
        },
    }
}

fn save_config_at_locked(
    path: &Path,
    is_portable: bool,
    mut config: AppConfig,
    fallback_window: Option<WindowGeometry>,
) -> Result<AppConfig, String> {
    // Preserve authoritative [Window] geometry from state/disk when JS does not provide one.
    if config.window.is_none() {
        if let Some(w) = fallback_window {
            config.window = Some(w);
        } else if let Ok(existing_text) = fs::read_to_string(path) {
            let existing = parse_ini(
                &existing_text,
                path.to_string_lossy().to_string(),
                is_portable,
            );
            config.window = existing.window;
        }
    }

    write_config_atomic_locked(path, is_portable, &mut config)?;
    Ok(config)
}

/// Atomically persists full app config, preserving `[Window]` when `config.window` is `None`.
pub fn save_config(
    config: AppConfig,
    fallback_window: Option<WindowGeometry>,
) -> Result<AppConfig, String> {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (path, is_portable) = resolve_config_location();
    save_config_at_locked(&path, is_portable, config, fallback_window)
}

fn update_window_geometry_at_locked(
    path: &Path,
    is_portable: bool,
    geom: WindowGeometry,
) -> Result<(), String> {
    if geom.width == 0 || geom.height == 0 {
        return Ok(());
    }
    let path_str = path.to_string_lossy().to_string();
    let (mut cfg, existed) = match fs::read_to_string(path) {
        Ok(content) => (parse_ini(&content, path_str, is_portable), true),
        Err(_) => (
            AppConfig {
                config_path: path_str,
                is_portable,
                ..AppConfig::default()
            },
            false,
        ),
    };

    if existed && cfg.window.as_ref() == Some(&geom) {
        return Ok(());
    }

    cfg.window = Some(geom);
    write_config_atomic_locked(path, is_portable, &mut cfg)
}

/// Reloads the live INI under the write lock, updates only `[Window]`, and writes atomically.
pub fn update_window_geometry(geom: WindowGeometry) -> Result<(), String> {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (path, is_portable) = resolve_config_location();
    update_window_geometry_at_locked(&path, is_portable, geom)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_ini_path(tag: &str) -> PathBuf {
        let seq = CONFIG_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "ate_config_test_{}_{}_{}.ini",
            tag,
            std::process::id(),
            seq
        ))
    }

    #[test]
    fn test_default_ini_generation_and_first_run_create() {
        let path = temp_ini_path("first_run");
        let _ = fs::remove_file(&path);
        assert!(!path.exists());

        let cfg = {
            let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
            let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_create_config_at_locked(&path, true)
        };

        assert!(path.exists(), "INI should be created immediately on first run");
        let disk = fs::read_to_string(&path).expect("read created ini");
        let _ = fs::remove_file(&path);

        assert_eq!(cfg.general.language, "en");
        assert_eq!(cfg.general.startup_palette, "remember");
        assert!(!cfg.general.show_grid);
        assert!(!cfg.general.show_game_grid);
        assert!(cfg.general.show_cnc_reloaded);
        assert_eq!(cfg.general.last_native_directory, "");
        assert_eq!(cfg.window, None);
        assert!(cfg.updates.check_on_startup);
        assert_eq!(cfg.updates.skipped_version, "");
        assert_eq!(cfg.updates.last_check_ts, 0);
        assert!(cfg.hotkeys.is_empty());
        assert!(cfg.palette_library.pinned.is_empty());
        assert!(cfg.palette_library.last_used.is_empty());
        assert!(cfg.palette_library.usage_count.is_empty());
        assert!(cfg.palette_library.custom_folders.is_empty());
        assert!(cfg.palette_library.custom_palettes.is_empty());

        assert!(disk.contains("[General]\n"));
        assert!(disk.contains("Language=en\n"));
        assert!(disk.contains("StartupPalette=remember\n"));
        assert!(disk.contains("ShowGrid=false\n"));
        assert!(disk.contains("ShowGameGrid=false\n"));
        assert!(disk.contains("ShowCnCReloaded=true\n"));
        assert!(disk.contains("LastNativeDirectory=\n"));
        assert!(!disk.contains("[Window]\n"), "Window section must be omitted until recorded");
        assert!(disk.contains("[Updates]\n"));
        assert!(disk.contains("CheckOnStartup=true\n"));
        assert!(disk.contains("[Hotkeys]\n"));
        assert!(disk.contains("[PaletteLibrary]\n"));
        assert!(disk.contains("Pinned=\n"));
        assert!(disk.contains("[PaletteUsage]\n"));
        assert!(disk.contains("[CustomPaletteFolders]\n"));
        assert!(disk.contains("[CustomPalettes]\n"));
    }

    #[test]
    fn test_full_ini_roundtrip_all_sections_and_palette_formats() {
        // Build lossless westwood6 768-byte buffer covering all 6-bit values 0..=63
        let mut raw_ww6 = vec![0u8; 768];
        for i in 0..256 {
            raw_ww6[i * 3] = (i % 64) as u8;
            raw_ww6[i * 3 + 1] = ((i * 3) % 64) as u8;
            raw_ww6[i * 3 + 2] = (63 - (i % 64)) as u8;
        }
        let ww6_colors = rgb8_from_westwood6(&raw_ww6).expect("valid ww6");

        // Build full 8-bit JASC-PAL buffer covering 0..=255
        let mut jasc_colors = Vec::with_capacity(256);
        for i in 0..256 {
            jasc_colors.push([i as u8, (255 - i) as u8, ((i * 7) % 256) as u8]);
        }
        let jasc_text = jasc8_from_rgb8(&jasc_colors);
        let reparsed_jasc_colors = rgb8_from_jasc8(&jasc_text).expect("valid jasc");
        assert_eq!(reparsed_jasc_colors, jasc_colors);

        let cfg = AppConfig {
            config_path: r"C:\Apps\Advanced-TMP-Editor.ini".to_string(),
            is_portable: true,
            general: GeneralConfig {
                language: "zh-hant".to_string(),
                startup_palette: "pal_custom_ww6".to_string(),
                show_grid: true,
                show_game_grid: true,
                show_cnc_reloaded: false,
                last_native_directory: r"C:\Games\RA2\Maps".to_string(),
            },
            window: Some(WindowGeometry {
                x: 160,
                y: 90,
                width: 1360,
                height: 820,
                maximized: true,
            }),
            updates: UpdatesConfig {
                check_on_startup: false,
                skipped_version: "v2.3.0".to_string(),
                last_check_ts: 1735000000123,
            },
            hotkeys: BTreeMap::from([
                ("edit.copyFull".to_string(), "Ctrl+Shift+C".to_string()),
                ("view.toggleGrid".to_string(), String::new()),
                ("view.zoomIn".to_string(), "Ctrl++".to_string()),
            ]),
            palette_library: PaletteLibraryConfig {
                pinned: vec!["game_ts_isotem".to_string(), "pal_custom_ww6".to_string()],
                last_used: vec![
                    PaletteLastUsedEntry {
                        id: "pal_custom_ww6".to_string(),
                        name: "Terrain | 6-bit".to_string(),
                        path: vec![
                            "FolderA".to_string(),
                            "Sub/Slash %25".to_string(),
                            "Terrain | 6-bit".to_string(),
                        ],
                    },
                    PaletteLastUsedEntry {
                        id: "game_ts_isotem".to_string(),
                        name: "isotem".to_string(),
                        path: vec!["isotem".to_string()],
                    },
                ],
                usage_count: BTreeMap::from([
                    ("game_ts_isotem".to_string(), 14),
                    ("pal_custom_ww6".to_string(), 5),
                ]),
                custom_folders: vec![
                    vec!["FolderA".to_string()],
                    vec!["FolderA".to_string(), "Sub/Slash %25".to_string()],
                    vec!["EmptyFolder".to_string()],
                ],
                custom_palettes: vec![
                    CustomPaletteEntry {
                        id: "pal_custom_ww6".to_string(),
                        name: "Terrain | 6-bit".to_string(),
                        path: vec!["FolderA".to_string(), "Sub/Slash %25".to_string()],
                        format: "westwood6".to_string(),
                        colors: ww6_colors.clone(),
                    },
                    CustomPaletteEntry {
                        id: "pal_custom_jasc".to_string(),
                        name: "Full 8-bit JASC".to_string(),
                        path: Vec::new(),
                        format: "jasc8".to_string(),
                        colors: jasc_colors.clone(),
                    },
                ],
            },
        };

        let ini = serialize_ini(&cfg);
        assert!(ini.contains("[General]\n"));
        assert!(ini.contains("Language=zh-hant\n"));
        assert!(ini.contains("StartupPalette=pal_custom_ww6\n"));
        assert!(ini.contains("ShowGrid=true\n"));
        assert!(ini.contains("ShowGameGrid=true\n"));
        assert!(ini.contains("ShowCnCReloaded=false\n"));
        assert!(ini.contains("LastNativeDirectory=C:\\Games\\RA2\\Maps\n"));
        assert!(ini.contains("[Window]\nX=160\nY=90\nWidth=1360\nHeight=820\nMaximized=true\n"));
        assert!(ini.contains("[Updates]\nCheckOnStartup=false\nSkippedVersion=v2.3.0\nLastCheckTs=1735000000123\n"));
        assert!(ini.contains("edit.copyFull=Ctrl+Shift+C\n"));
        assert!(ini.contains("view.toggleGrid=\n"));
        assert!(ini.contains("view.zoomIn=Ctrl++\n"));
        assert!(ini.contains("Pinned=game_ts_isotem,pal_custom_ww6\n"));
        assert!(ini.contains("[PaletteLastUsed.0]\n"));
        assert!(ini.contains("[PaletteLastUsed.1]\n"));
        assert!(ini.contains("[CustomPaletteFolders]\n0=FolderA\n1=FolderA/Sub%2FSlash %2525\n2=EmptyFolder\n"));
        assert!(ini.contains("[CustomPalettes]\n0=pal_custom_ww6\n1=pal_custom_jasc\n"));
        assert!(ini.contains("[CustomPalette.pal_custom_ww6]\n"));
        assert!(ini.contains("Format=westwood6\n"));
        assert!(ini.contains("[CustomPalette.pal_custom_jasc]\n"));
        assert!(ini.contains("Format=jasc8\n"));
        assert!(ini.contains("255=255,0,249\n"));

        let parsed = parse_ini(&ini, cfg.config_path.clone(), true);
        assert_eq!(parsed, cfg);

        // Verify exact byte-for-byte lossless reconstruction for both formats
        let reconstructed_ww6 = westwood6_from_rgb8(&parsed.palette_library.custom_palettes[0].colors);
        assert_eq!(reconstructed_ww6, raw_ww6);

        let reconstructed_jasc = jasc8_from_rgb8(&parsed.palette_library.custom_palettes[1].colors);
        assert_eq!(reconstructed_jasc, jasc_text);
        assert_eq!(rgb8_from_jasc8(&reconstructed_jasc).unwrap(), jasc_colors);
    }

    #[test]
    fn test_non_destructive_window_and_config_updates() {
        let path = temp_ini_path("non_destructive");
        let _ = fs::remove_file(&path);

        let initial = AppConfig {
            general: GeneralConfig {
                language: "es".to_string(),
                startup_palette: "game_ra2_isotem".to_string(),
                show_grid: true,
                show_game_grid: false,
                show_cnc_reloaded: false,
                last_native_directory: r"D:\Mods\TS".to_string(),
            },
            updates: UpdatesConfig {
                check_on_startup: false,
                skipped_version: "v2.4.0".to_string(),
                last_check_ts: 999999,
            },
            hotkeys: BTreeMap::from([("file.save".to_string(), "Ctrl+Alt+S".to_string())]),
            palette_library: PaletteLibraryConfig {
                pinned: vec!["game_ra2_isotem".to_string()],
                usage_count: BTreeMap::from([("game_ra2_isotem".to_string(), 7)]),
                ..PaletteLibraryConfig::default()
            },
            ..AppConfig::default()
        };

        {
            let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
            let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            save_config_at_locked(&path, true, initial.clone(), None).expect("initial save");

            // Update [Window] only — all JS sections must remain intact
            let geom = WindowGeometry {
                x: 200,
                y: 120,
                width: 1280,
                height: 780,
                maximized: false,
            };
            update_window_geometry_at_locked(&path, true, geom.clone()).expect("update window");

            let after_win = parse_ini(
                &fs::read_to_string(&path).expect("read after win"),
                path.to_string_lossy().to_string(),
                true,
            );
            assert_eq!(after_win.window, Some(geom.clone()));
            assert_eq!(after_win.general.language, "es");
            assert_eq!(after_win.general.startup_palette, "game_ra2_isotem");
            assert_eq!(after_win.hotkeys.get("file.save").map(String::as_str), Some("Ctrl+Alt+S"));
            assert_eq!(after_win.palette_library.pinned, vec!["game_ra2_isotem"]);

            // Now simulate JS saving updated prefs with window: None — [Window] must NOT be wiped
            let mut js_update = initial;
            js_update.general.language = "de".to_string();
            js_update.window = None;
            save_config_at_locked(&path, true, js_update, None).expect("js save");

            let after_js = parse_ini(
                &fs::read_to_string(&path).expect("read after js"),
                path.to_string_lossy().to_string(),
                true,
            );
            assert_eq!(after_js.general.language, "de");
            assert_eq!(after_js.window, Some(geom));
        }

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_hand_edited_ini_resilience_and_clamping() {
        let hand_edited = "\u{feff}; Hand-edited INI\n\
            # Hash comment\n\
            [General]\n\
            Language = INVALID_LANG\n\
            StartupPalette =   \n\
            ShowGrid = yes\n\
            ShowGameGrid = 1\n\
            ShowCnCReloaded = off\n\
            \n\
            [Window]\n\
            X = not_a_number\n\
            Y = 50\n\
            Width = 1000\n\
            Height = 700\n\
            \n\
            [Updates]\n\
            CheckOnStartup = nope\n\
            LastCheckTs = invalid\n\
            \n\
            [Hotkeys]\n\
            bad key! = Ctrl+A\n\
            file.new = Ctrl+Alt+N\n\
            edit.delete = \n\
            \n\
            [PaletteLibrary]\n\
            Pinned = game_ts_isotem, , game_ts_isotem, pal_hand\n\
            LastUsed.0 = pal_hand|Hand Pal|MyFolder/Hand Pal\n\
            \n\
            [CustomPalette.pal_hand]\n\
            Name = Hand Pal\n\
            Path = MyFolder\n\
            Format = weird\n\
            0 = -10, 300, 128\n\
            5 = 64, 128, 255\n\
            999 = 1, 2, 3\n\
            7 = bad,rgb\n";

        let parsed = parse_ini(hand_edited, "test.ini".to_string(), true);
        assert_eq!(parsed.general.language, "en");
        assert_eq!(parsed.general.startup_palette, "remember");
        assert!(parsed.general.show_grid);
        assert!(parsed.general.show_game_grid);
        assert!(!parsed.general.show_cnc_reloaded);
        assert_eq!(parsed.window, None, "Partial/corrupt [Window] must be ignored");
        assert!(parsed.updates.check_on_startup);
        assert_eq!(parsed.updates.last_check_ts, 0);
        assert_eq!(parsed.hotkeys.len(), 2);
        assert_eq!(parsed.hotkeys.get("file.new").map(String::as_str), Some("Ctrl+Alt+N"));
        assert_eq!(parsed.hotkeys.get("edit.delete").map(String::as_str), Some(""));
        assert_eq!(parsed.palette_library.pinned, vec!["game_ts_isotem", "pal_hand"]);
        assert_eq!(parsed.palette_library.last_used.len(), 1);
        assert_eq!(parsed.palette_library.last_used[0].path, vec!["MyFolder", "Hand Pal"]);

        // Hand-added [CustomPalette.pal_hand] discovered even without [CustomPalettes] index
        assert_eq!(parsed.palette_library.custom_palettes.len(), 1);
        let pal = &parsed.palette_library.custom_palettes[0];
        assert_eq!(pal.id, "pal_hand");
        assert_eq!(pal.format, "westwood6");
        assert_eq!(pal.colors.len(), 256);
        assert_eq!(pal.colors[0], [0, 255, 128]);
        assert_eq!(pal.colors[5], [64, 128, 255]);
        assert_eq!(pal.colors[7], [0, 0, 0]);
        assert_eq!(pal.colors[255], [0, 0, 0]);
    }

    #[test]
    fn test_window_clamping_against_monitor_work_area() {
        let mon_1080_150 = MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1020,
            scale_factor: 1.5,
        };
        let mon_secondary = MonitorRect {
            x: 1920,
            y: 0,
            width: 1280,
            height: 680,
            scale_factor: 1.0,
        };

        // Default startup centers inside primary work area without overflowing taskbar
        let def = compute_clamped_window_geometry(None, &[mon_1080_150], Some(mon_1080_150), 16, 40)
            .expect("default geometry");
        assert!(def.x >= mon_1080_150.x);
        assert!(def.y >= mon_1080_150.y);
        assert!(def.x as i64 + def.width as i64 <= mon_1080_150.x as i64 + mon_1080_150.width as i64);
        assert!(def.y as i64 + def.height as i64 <= mon_1080_150.y as i64 + mon_1080_150.height as i64);
        assert!(!def.maximized);

        // Saved geometry off-screen on a disconnected monitor falls back and clamps into primary
        let offscreen = WindowGeometry {
            x: -5000,
            y: 4000,
            width: 3840,
            height: 2160,
            maximized: true,
        };
        let clamped = compute_clamped_window_geometry(
            Some(&offscreen),
            &[mon_1080_150],
            Some(mon_1080_150),
            16,
            40,
        )
        .expect("clamped offscreen");
        assert!(clamped.x >= mon_1080_150.x);
        assert!(clamped.y >= mon_1080_150.y);
        assert!(clamped.width <= mon_1080_150.width);
        assert!(clamped.height <= mon_1080_150.height);
        assert!(clamped.maximized);

        // Saved geometry intersecting secondary monitor clamps to secondary work area
        let on_second = WindowGeometry {
            x: 2400,
            y: 400,
            width: 1200,
            height: 800,
            maximized: false,
        };
        let clamped_sec = compute_clamped_window_geometry(
            Some(&on_second),
            &[mon_1080_150, mon_secondary],
            Some(mon_1080_150),
            16,
            40,
        )
        .expect("clamped secondary");
        assert!(clamped_sec.x >= mon_secondary.x);
        assert!(clamped_sec.y >= mon_secondary.y);
        assert!(clamped_sec.x as i64 + clamped_sec.width as i64 <= mon_secondary.x as i64 + mon_secondary.width as i64);
        assert!(clamped_sec.y as i64 + clamped_sec.height as i64 <= mon_secondary.y as i64 + mon_secondary.height as i64);
    }
}
