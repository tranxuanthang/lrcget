//! Light cues: per-song beat sequences for HyperHDR (played back by the
//! youtube-music "light-cues" plugin).
//!
//! A cue file is JSON (`{artist} - {title}.json` in the user's cues folder):
//! override sections with the beats that should flash inside them. This module
//! stores the folder setting, loads/saves the files, separates the song into
//! Demucs stems and detects beats (onsets) in one stem for a section.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::decoder;
use crate::vocal_stem;

const SETTINGS_FILE: &str = "light-cues.json";
const STEMS: [&str; 4] = ["drums", "bass", "other", "vocals"];

// ---------------------------------------------------------------- settings

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    folder: Option<String>,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("Failed to resolve app config directory: {err}"))?;
    Ok(dir.join(SETTINGS_FILE))
}

fn read_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn get_folder(app: &AppHandle) -> Option<String> {
    read_settings(app).folder.filter(|folder| !folder.is_empty())
}

pub fn set_folder(app: &AppHandle, folder: Option<String>) -> Result<(), String> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let settings = Settings { folder };
    let text = serde_json::to_string_pretty(&settings).map_err(|err| err.to_string())?;
    std::fs::write(path, text).map_err(|err| format!("Failed to save settings: {err}"))
}

// ---------------------------------------------------------------- cue files

/// `{artist} - {title}.json`, with characters Windows doesn't allow replaced.
pub fn file_name(artist: &str, title: &str) -> String {
    let raw = format!("{} - {}", artist.trim(), title.trim());
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim_matches(|c| c == '.' || c == ' ');
    format!("{}.json", if cleaned.is_empty() { "untitled" } else { cleaned })
}

fn cue_path(app: &AppHandle, artist: &str, title: &str) -> Result<PathBuf, String> {
    let folder = get_folder(app).ok_or("Choose a cues folder first")?;
    Ok(Path::new(&folder).join(file_name(artist, title)))
}

/// The raw JSON of the song's cue file, or None if there is none yet.
pub fn load(app: &AppHandle, artist: &str, title: &str) -> Result<Option<String>, String> {
    let path = cue_path(app, artist, title)?;
    if !path.is_file() {
        return Ok(None);
    }
    std::fs::read_to_string(&path)
        .map(Some)
        .map_err(|err| format!("Failed to read {}: {err}", path.display()))
}

/// Whether the song has a cue file with at least one section.
pub fn has_cues(app: &AppHandle, artist: &str, title: &str) -> bool {
    load(app, artist, title)
        .ok()
        .flatten()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|value| value.get("sections")?.as_array().map(|s| !s.is_empty()))
        .unwrap_or(false)
}

/// Writes the cue file (pretty-printed) and returns its path.
pub fn save(app: &AppHandle, artist: &str, title: &str, content: &str) -> Result<String, String> {
    let value: serde_json::Value =
        serde_json::from_str(content).map_err(|err| format!("Invalid cue JSON: {err}"))?;
    let path = cue_path(app, artist, title)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let text = serde_json::to_string_pretty(&value).map_err(|err| err.to_string())?;
    std::fs::write(&path, text).map_err(|err| format!("Failed to write {}: {err}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------- MVAA's marks

/// The part of a song that MVAA's party mix uses, in seconds: whole from `full` to
/// `ends`, and lit at most from `from` to `to` (its transitions).
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct CueMarks {
    from: f64,
    full: f64,
    ends: f64,
    to: f64,
}

/// MVAA keeps them in `mix.json`, beside the songs it makes for LRCGET, by file name.
/// None if the song isn't one of those.
pub fn marks(file_path: &str) -> Result<Option<CueMarks>, String> {
    let path = Path::new(file_path);
    let list = path.with_file_name("mix.json");
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return Ok(None);
    };
    if !list.is_file() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&list)
        .map_err(|err| format!("Failed to read {}: {err}", list.display()))?;
    let all: serde_json::Value = serde_json::from_str(&text)
        .map_err(|err| format!("Failed to read {}: {err}", list.display()))?;
    Ok(all.get(name).and_then(|value| serde_json::from_value(value.clone()).ok()))
}

// ---------------------------------------------------------------- stems

fn stems_cache_dir(app: &AppHandle, source: &Path) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|err| format!("Failed to resolve app cache directory: {err}"))?;
    Ok(root.join("cue-stems").join(vocal_stem::cache_key(source)))
}

fn find_stem(root: &Path, name: &str, depth: u32) -> Option<PathBuf> {
    if depth > 4 || !root.is_dir() {
        return None;
    }
    let wanted = format!("{name}.wav");
    for entry in std::fs::read_dir(root).ok()?.flatten() {
        let path = entry.path();
        if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some(wanted.as_str()) {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_stem(&path, name, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

/// Path of one Demucs stem (drums, bass, other, vocals), separating the song
/// into all four on first use. Results are cached per file.
pub async fn stem(app: &AppHandle, file_path: &str, name: &str) -> Result<PathBuf, String> {
    if !STEMS.contains(&name) {
        return Err(format!("Unknown stem: {name}"));
    }

    // the lyrics editor may already have a (higher quality) vocal stem
    if name == "vocals" {
        if let Some(existing) = vocal_stem::find_existing_vocal_stem(app, file_path)? {
            return Ok(existing);
        }
    }

    let source = vocal_stem::normalize_source_path(file_path)?;
    let out_dir = stems_cache_dir(app, &source)?;
    if let Some(found) = find_stem(&out_dir, name, 0) {
        return Ok(found);
    }

    std::fs::create_dir_all(&out_dir).map_err(|err| format!("Failed to create stem cache: {err}"))?;
    let _guard = vocal_stem::try_claim_job(&out_dir.to_string_lossy())?;
    if let Some(found) = find_stem(&out_dir, name, 0) {
        return Ok(found);
    }

    vocal_stem::run_demucs_with(&["-n", "htdemucs"], &out_dir, &source).await?;
    find_stem(&out_dir, name, 0)
        .ok_or_else(|| format!("Demucs finished but {name}.wav was not found"))
}

/// Stems already on disk for the song, by name: `drums`, `bass`, `other`,
/// `vocals` (4-stem separation) and `vocals` / `instrumental` from the lyrics
/// editor's 2-stem separation. Nothing is separated here.
pub fn existing_stems(app: &AppHandle, file_path: &str) -> Result<BTreeMap<String, String>, String> {
    let mut stems = BTreeMap::new();
    let as_string = |path: PathBuf| path.to_string_lossy().into_owned();

    if let Some(vocals) = vocal_stem::find_existing_vocal_stem(app, file_path)? {
        let no_vocals = vocals.with_file_name("no_vocals.wav");
        if no_vocals.is_file() {
            stems.insert("instrumental".to_string(), as_string(no_vocals));
        }
        stems.insert("vocals".to_string(), as_string(vocals));
    }

    let source = vocal_stem::normalize_source_path(file_path)?;
    let out_dir = stems_cache_dir(app, &source)?;
    for name in STEMS {
        if let Some(path) = find_stem(&out_dir, name, 0) {
            stems.entry(name.to_string()).or_insert_with(|| as_string(path));
        }
    }
    Ok(stems)
}

/// Runs the 4-stem separation (if not done yet) and returns all stems.
pub async fn separate_all(app: &AppHandle, file_path: &str) -> Result<BTreeMap<String, String>, String> {
    stem(app, file_path, "drums").await?;
    existing_stems(app, file_path)
}

// ---------------------------------------------------------------- beats

/// What to listen to when generating beats for a section.
pub(crate) struct Detector {
    pub(crate) stem: Option<&'static str>, // None = the full mix
    lowpass_hz: Option<f32>,
    min_gap: f64, // seconds between beats
}

pub(crate) fn detector(source: &str) -> Result<Detector, String> {
    Ok(match source {
        "kick" => Detector { stem: Some("drums"), lowpass_hz: Some(150.0), min_gap: 0.12 },
        "drums" => Detector { stem: Some("drums"), lowpass_hz: None, min_gap: 0.09 },
        "bass" => Detector { stem: Some("bass"), lowpass_hz: Some(300.0), min_gap: 0.1 },
        "vocals" => Detector { stem: Some("vocals"), lowpass_hz: None, min_gap: 0.12 },
        "other" => Detector { stem: Some("other"), lowpass_hz: None, min_gap: 0.1 },
        "mix" => Detector { stem: None, lowpass_hz: Some(150.0), min_gap: 0.12 },
        _ => return Err(format!("Beats can't be generated for source \"{source}\"")),
    })
}

/// Beat times (seconds, song time) in `[start, end)` of the chosen source.
/// `sensitivity` 0..1: higher finds more (quieter) beats; 0.5 is the default.
pub async fn generate_beats(
    app: &AppHandle,
    file_path: &str,
    source: &str,
    start: f64,
    end: f64,
    sensitivity: f64,
) -> Result<Vec<f64>, String> {
    if !(end > start) || start < 0.0 {
        return Err("Invalid section range".to_string());
    }
    let det = detector(source)?;
    let path = match det.stem {
        Some(name) => stem(app, file_path, name).await?,
        None => vocal_stem::normalize_source_path(file_path)?,
    };

    let start_ms = (start * 1000.0).floor() as i64;
    let end_ms = (end * 1000.0).ceil() as i64;
    let slice = tokio::task::spawn_blocking(move || decoder::decode_slice(&path, start_ms, end_ms))
        .await
        .map_err(|err| format!("Decode task failed: {err}"))?
        .map_err(|err| format!("Failed to decode audio: {err}"))?;

    let offset = start_ms as f64 / 1000.0;
    Ok(detect_onsets(&slice.samples, slice.sample_rate, &det, sensitivity)
        .onsets
        .into_iter()
        .map(|onset| round_ms(onset.time + offset))
        .filter(|t| *t >= start && *t < end)
        .collect())
}

pub(crate) fn round_ms(t: f64) -> f64 {
    (t * 1000.0).round() / 1000.0
}

pub(crate) const HOP_SECONDS: f64 = 0.005;

pub(crate) struct Onset {
    pub(crate) time: f64,
    pub(crate) strength: f64,
}

/// What `detect_onsets` heard: the onsets and the loudness (log RMS) per hop.
#[derive(Default)]
pub(crate) struct Heard {
    pub(crate) onsets: Vec<Onset>,
    pub(crate) loudness: Vec<f64>,
}

/// Energy-rise onset detector: RMS envelope in 5 ms hops (optionally low-passed
/// first), its rise over 10 ms, then peaks above an adaptive threshold, whose
/// exact start `refine_onset` finds.
pub(crate) fn detect_onsets(samples: &[f32], sample_rate: u32, det: &Detector, sensitivity: f64) -> Heard {
    if samples.is_empty() || sample_rate == 0 {
        return Heard::default();
    }
    let sr = sample_rate as f64;

    let filtered: Vec<f32> = match det.lowpass_hz {
        Some(hz) => lowpass(&lowpass(samples, hz, sample_rate), hz, sample_rate),
        None => samples.to_vec(),
    };

    let hop = ((sr * HOP_SECONDS) as usize).max(1);
    let win = hop * 4;
    let frames = filtered.len().saturating_sub(win) / hop + 1;
    if frames < 4 {
        return Heard::default();
    }

    let env: Vec<f64> = (0..frames)
        .map(|f| {
            let chunk = &filtered[f * hop..(f * hop + win).min(filtered.len())];
            let energy = chunk.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>() / chunk.len() as f64;
            (1.0 + 100.0 * energy.sqrt()).ln()
        })
        .collect();

    let flux: Vec<f64> = (0..frames)
        .map(|i| if i >= 2 { (env[i] - env[i - 2]).max(0.0) } else { 0.0 })
        .collect();

    let max_flux = flux.iter().cloned().fold(0.0, f64::max);
    let max_env = env.iter().cloned().fold(0.0, f64::max);
    if max_flux <= 0.0 {
        return Heard { onsets: Vec::new(), loudness: env };
    }

    let s = sensitivity.clamp(0.0, 1.0);
    let ratio = 2.0 - s;               // 1.5 at the default
    let floor = max_flux * (0.25 - 0.2 * s); // 0.15 of the strongest rise at the default
    let quiet = max_env * 0.15;        // ignore near-silence

    // moving average of the flux over ±150 ms (prefix sums)
    let reach = ((0.15 * sr) as usize / hop).max(1);
    let mut prefix = vec![0.0; frames + 1];
    for i in 0..frames {
        prefix[i + 1] = prefix[i] + flux[i];
    }

    let min_gap_frames = ((det.min_gap * sr) as usize / hop).max(1);
    let mut onsets: Vec<(usize, f64)> = Vec::new();
    for i in 1..frames - 1 {
        let v = flux[i];
        if v < flux[i - 1] || v < flux[i + 1] || env[i] < quiet {
            continue;
        }
        let lo = i.saturating_sub(reach);
        let hi = (i + reach + 1).min(frames);
        let mean = (prefix[hi] - prefix[lo]) / (hi - lo) as f64;
        if v < mean * ratio || v < floor {
            continue;
        }
        match onsets.last_mut() {
            Some((last, strength)) if i - *last < min_gap_frames => {
                // too close: keep the stronger one
                if v > *strength {
                    *last = i;
                    *strength = v;
                }
            }
            _ => onsets.push((i, v)),
        }
    }

    let onsets = onsets
        .into_iter()
        .map(|(i, strength)| Onset {
            time: refine_onset(&filtered, i.saturating_sub(1) * hop, sr),
            strength,
        })
        .collect();
    Heard { onsets, loudness: env }
}

/// The 20 ms windows of the detector see a hit about 16 ms before it starts.
/// This looks around `near` (a sample index) with 6 ms windows every 1 ms, and
/// returns the time where the steepest rise has made a quarter of its way up.
fn refine_onset(samples: &[f32], near: usize, sr: f64) -> f64 {
    const WINDOW: usize = 6; // ms, also the span the rise is measured over
    let ms = ((sr * 0.001) as usize).max(1);
    let from = near.saturating_sub(30 * ms);
    let to = (near + 70 * ms).min(samples.len());
    let window = WINDOW * ms;
    if to < from + window + WINDOW * ms + ms {
        return near as f64 / sr;
    }

    let env: Vec<f64> = (0..(to - from - window) / ms)
        .map(|i| {
            let chunk = &samples[from + i * ms..from + i * ms + window];
            let energy = chunk.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>() / window as f64;
            (1.0 + 100.0 * energy.sqrt()).ln()
        })
        .collect();
    let mut peak = WINDOW;
    for i in WINDOW..env.len() {
        if env[i] - env[i - WINDOW] > env[peak] - env[peak - WINDOW] {
            peak = i;
        }
    }
    let foot = env[peak - WINDOW];
    let level = foot + 0.25 * (env[peak] - foot);
    let start = (peak - WINDOW..peak).find(|i| env[*i] >= level).unwrap_or(peak);
    // a window rises when its end reaches the hit
    (from + start * ms + window) as f64 / sr
}

fn lowpass(samples: &[f32], cutoff_hz: f32, sample_rate: u32) -> Vec<f32> {
    let dt = 1.0 / sample_rate as f32;
    let rc = 1.0 / (2.0 * std::f32::consts::PI * cutoff_hz);
    let alpha = dt / (rc + dt);
    let mut out = Vec::with_capacity(samples.len());
    let mut y = 0.0f32;
    for &x in samples {
        y += alpha * (x - y);
        out.push(y);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_name_replaces_forbidden_characters() {
        assert_eq!(file_name("AC/DC", "T.N.T.?"), "AC_DC - T.N.T._.json");
        assert_eq!(file_name(" ", " "), "-.json");
    }

    #[test]
    fn reads_the_marks_beside_the_song() {
        let dir = std::env::temp_dir().join(format!("lrcget-marks-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let song = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let missing = marks(&song("ñ.flac"));
        std::fs::write(
            dir.join("mix.json"),
            r#"{"ñ.flac": {"from": 0, "full": 8.5, "ends": 90, "to": 94.25}}"#,
        )
        .unwrap();
        let found = marks(&song("ñ.flac"));
        let other = marks(&song("other.flac"));
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(missing, Ok(None));
        assert_eq!(found, Ok(Some(CueMarks { from: 0.0, full: 8.5, ends: 90.0, to: 94.25 })));
        assert_eq!(other, Ok(None));
    }

    #[test]
    fn finds_kicks_in_a_synthetic_track() {
        let sr = 44_100u32;
        let mut samples = vec![0.0f32; sr as usize * 2];
        // a quiet hi-hat-like hiss everywhere, kicks (decaying 60 Hz) every 0.5 s
        for (i, s) in samples.iter_mut().enumerate() {
            *s = (((i * 7919) % 200) as f32 / 200.0 - 0.5) * 0.02;
        }
        for k in 0..4 {
            let start = (0.25 + k as f64 * 0.5) * sr as f64;
            for j in 0..(sr as usize / 5) {
                let t = j as f32 / sr as f32;
                samples[start as usize + j] += (2.0 * std::f32::consts::PI * 60.0 * t).sin() * (-t * 20.0).exp() * 0.8;
            }
        }
        let det = detector("kick").unwrap();
        let onsets: Vec<f64> = detect_onsets(&samples, sr, &det, 0.5).onsets.iter().map(|o| o.time).collect();
        assert_eq!(onsets.len(), 4, "{onsets:?}");
        for (k, t) in onsets.iter().enumerate() {
            assert!((t - (0.25 + k as f64 * 0.5)).abs() < 0.006, "{onsets:?}");
        }
    }
}
