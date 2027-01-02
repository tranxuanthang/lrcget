use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
use tokio::process::Command;
use xxhash_rust::xxh3::xxh3_64;

use crate::music;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
/// The usual model, and the slow one that separates a bit better: its stems are used first.
const MODEL: &str = "htdemucs";
const BEST: &str = "htdemucs_ft";
pub(crate) const STEMS: [&str; 4] = ["drums", "bass", "other", "vocals"];

pub(crate) struct JobGuard(String);

impl Drop for JobGuard {
    fn drop(&mut self) {
        if let Ok(mut jobs) = running_jobs().lock() {
            jobs.remove(&self.0);
        }
    }
}

fn running_jobs() -> &'static Mutex<HashSet<String>> {
    static JOBS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn strip_windows_extended_prefix(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let value = path.to_string_lossy();
        if let Some(stripped) = value.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

pub(crate) fn normalize_source_path(file_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(file_path);
    if !path.is_file() {
        return Err("Audio file not found".to_string());
    }

    let canonical = std::fs::canonicalize(&path).unwrap_or(path);
    Ok(strip_windows_extended_prefix(canonical))
}

/// What the song sounds like, not its tags or date: writing its tags must not
/// separate it again. A FLAC says it itself (the MD5 of its samples).
pub(crate) fn sound_key(path: &Path) -> std::io::Result<String> {
    let bytes = std::fs::read(path)?;
    if bytes.starts_with(b"fLaC") && bytes.len() > 42 && bytes[26..42].iter().any(|x| *x != 0) {
        return Ok(format!("flac-{}", bytes[26..42].iter().map(|x| format!("{x:02x}")).collect::<String>()));
    }
    let mut sound = &bytes[..];
    if sound.starts_with(b"ID3") && sound.len() > 10 {
        let size = sound[6..10].iter().fold(0usize, |sum, x| (sum << 7) | usize::from(x & 0x7f));
        sound = sound.get(10 + size..).unwrap_or(sound);
    }
    if sound.len() > 128 && sound[sound.len() - 128..].starts_with(b"TAG") {
        sound = &sound[..sound.len() - 128];
    }
    Ok(format!("{:016x}-{}", xxh3_64(sound), sound.len()))
}

fn cache_dir(app: &AppHandle, source: &Path) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|err| format!("Failed to resolve app cache directory: {err}"))?;
    let key = sound_key(source).map_err(|err| format!("Failed to read {}: {err}", source.display()))?;
    Ok(root.join("stems").join(key))
}

/// One stem in a folder: FLAC, or the WAV Demucs makes by itself.
pub(crate) fn stem_in(folder: &Path, name: &str) -> Option<PathBuf> {
    ["flac", "wav"].iter().map(|kind| folder.join(format!("{name}.{kind}"))).find(|path| path.is_file())
}

/// `{song folder}/separated/{model}/{song}`, where Demucs leaves them when the user runs it.
fn sidecar_dirs(source: &Path) -> Vec<PathBuf> {
    let (Some(parent), Some(stem)) = (source.parent(), source.file_stem()) else { return Vec::new() };
    let Ok(models) = std::fs::read_dir(parent.join("separated")) else { return Vec::new() };
    models.flatten().map(|model| model.path().join(stem)).filter(|folder| folder.is_dir()).collect()
}

/// The stems in the folders, the first ones first: `drums`, `bass`, `other`, `vocals`, and
/// `instrumental`, which is the other three together (music.rs) or Demucs' `no_vocals`.
fn stems_of(folders: &[PathBuf]) -> BTreeMap<String, PathBuf> {
    let mut stems = BTreeMap::new();
    for folder in folders {
        for name in STEMS {
            if let Some(path) = stem_in(folder, name) {
                stems.entry(name.to_string()).or_insert(path);
            }
        }
        if let Some(path) = music::path_in(folder).or_else(|| stem_in(folder, "no_vocals")) {
            stems.entry("instrumental".to_string()).or_insert(path);
        }
    }
    stems
}

/// The song's stems already on disk. Nothing is separated here.
pub fn existing_stems(app: &AppHandle, file_path: &str) -> Result<BTreeMap<String, PathBuf>, String> {
    let source = normalize_source_path(file_path)?;
    Ok(stems_of(&stem_dirs(&cache_dir(app, &source)?, &source)))
}

/// Where the song's stems may be, those of the best model first. The cache has the usual
/// model's in the song's folder and the best one's in another inside it.
fn stem_dirs(cache: &Path, source: &Path) -> Vec<PathBuf> {
    let (best, usual): (Vec<_>, Vec<_>) = sidecar_dirs(source).into_iter().partition(|folder| is_best(folder));
    [vec![cache.join(BEST)], best, vec![cache.to_path_buf()], usual].concat()
}

/// A folder of the best model: `{model}`, or `{model}/{song}`.
fn is_best(folder: &Path) -> bool {
    folder.ends_with(BEST) || folder.parent().is_some_and(|model| model.ends_with(BEST))
}

pub fn find_existing_vocal_stem(app: &AppHandle, file_path: &str) -> Result<Option<PathBuf>, String> {
    Ok(existing_stems(app, file_path)?.remove("vocals"))
}

pub(crate) fn try_claim_job(key: &str) -> Result<JobGuard, String> {
    let mut jobs = running_jobs()
        .lock()
        .map_err(|_| "Failed to lock vocal separation jobs".to_string())?;
    if !jobs.insert(key.to_string()) {
        return Err("Vocal separation is already running for this track".to_string());
    }
    Ok(JobGuard(key.to_string()))
}

fn is_not_found(err: &str) -> bool {
    let lower = err.to_lowercase();
    lower.contains("cannot find")
        || lower.contains("not found")
        || lower.contains("os error 2")
        || lower.contains("program not found")
        || lower.contains("no such file")
}

async fn run_demucs_command(
    program: &str,
    prefix_args: &[&str],
    demucs_args: &[&str],
    out_dir: &Path,
    source_path: &Path,
) -> Result<(), String> {
    let mut cmd = Command::new(program);
    cmd.args(prefix_args)
        .args(demucs_args)
        .arg("-o")
        .arg(out_dir)
        .arg(source_path)
        // Python defaults stdout to the Windows ANSI codepage (cp1252) when piped,
        // so demucs crashes printing track names with non-Latin-1 characters.
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1");

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .await
        .map_err(|err| format!("Failed to run {program}: {err}"))?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let details = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };

    Err(if details.is_empty() {
        format!("{program} failed with status {}", output.status)
    } else {
        format!("{program} failed: {details}")
    })
}

/// Runs Demucs with the given options (e.g. `--shifts=4`), trying the
/// usual ways it is installed.
pub(crate) async fn run_demucs_with(
    demucs_args: &[&str],
    out_dir: &Path,
    source_path: &Path,
) -> Result<(), String> {
    let attempts: &[(&str, &[&str])] = &[
        ("demucs", &[]),
        ("python", &["-m", "demucs"]),
        ("python3", &["-m", "demucs"]),
        ("py", &["-m", "demucs"]),
    ];

    let mut last_error = String::from("Demucs is not installed or not on PATH");
    for (program, prefix_args) in attempts {
        match run_demucs_command(program, prefix_args, demucs_args, out_dir, source_path).await {
            Ok(()) => return Ok(()),
            Err(err) if is_not_found(&err) => {
                last_error = err;
            }
            Err(err) => return Err(err),
        }
    }

    Err(format!(
        "{last_error}. Install Demucs and ensure `demucs` is on PATH."
    ))
}

/// The song's four stems, for the lyrics and the light cues, separating it if some are missing.
/// `best`: by the best model, which takes some 4 times as long.
pub async fn separate(app: &AppHandle, file_path: &str, best: bool) -> Result<BTreeMap<String, PathBuf>, String> {
    let source = normalize_source_path(file_path)?;
    let cache = cache_dir(app, &source)?;
    let mut folders = stem_dirs(&cache, &source);
    folders.retain(|folder| !best || is_best(folder));
    let there = stems_of(&folders);
    if STEMS.iter().all(|name| there.contains_key(*name)) {
        return existing_stems(app, file_path);
    }
    let (model, folder, part) = match best {
        true => (BEST, cache.join(BEST), cache.with_extension("ft.part")),
        false => (MODEL, cache.clone(), cache.with_extension("part")),
    };
    let _guard = try_claim_job(&folder.to_string_lossy())?;

    // in another folder until it's done: half of them must not look like all
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part).map_err(|err| format!("Failed to create the stem cache: {err}"))?;
    // clamp: by itself Demucs turns down a stem that clips, and they no longer add up to the song
    let options =
        ["-n", model, "--shifts=4", "--flac", "--clip-mode", "clamp", "--filename", "{stem}.{ext}"];
    let done = match run_demucs_with(&options, &part, &source).await {
        Ok(()) => keep(&part.join(model), &folder),
        Err(err) => Err(err),
    };
    let _ = std::fs::remove_dir_all(&part);
    done?;
    existing_stems(app, file_path)
}

/// Moves the new stems to their folder, and takes away what they replace.
fn keep(made: &Path, folder: &Path) -> Result<(), String> {
    if let Some(missing) = STEMS.iter().find(|name| stem_in(made, name).is_none()) {
        return Err(format!("Demucs finished but there is no {missing}"));
    }
    std::fs::create_dir_all(folder).map_err(|err| format!("Failed to create the stem cache: {err}"))?;
    for path in STEMS.iter().filter_map(|name| stem_in(made, name)) {
        let to = folder.join(path.file_name().unwrap_or_default());
        // one that is playing can't be replaced, and is as good
        if let Err(err) = std::fs::rename(&path, &to) {
            if !to.is_file() {
                return Err(format!("Failed to save {}: {err}", to.display()));
            }
        }
    }
    if let Some(two) = stem_in(folder, "no_vocals") {
        let _ = std::fs::remove_file(two);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("lrcget-stems-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn touch(folder: &Path, names: &[&str]) {
        fs::create_dir_all(folder).unwrap();
        for name in names {
            fs::write(folder.join(name), name).unwrap();
        }
    }

    #[test]
    fn the_key_is_the_sound_and_not_the_tags() {
        let root = folder("key");
        let write = |name: &str, parts: &[&[u8]]| {
            let path = root.join(name);
            fs::write(&path, parts.concat()).unwrap();
            sound_key(&path).unwrap()
        };
        let sound = [7u8; 400];
        let plain = write("a.mp3", &[&sound]);
        // an ID3v2 tag of 130 bytes before, and an ID3v1 one after
        let mut last = [0u8; 128];
        last[..3].copy_from_slice(b"TAG");
        assert_eq!(write("b.mp3", &[b"ID3\x04\x00\x00\x00\x00\x01\x02", &[1; 130], &sound, &last]), plain);
        assert_ne!(write("c.mp3", &[&sound, b"more"]), plain);

        let flac = |md5: u8, tags: &[u8]| write("d.flac", &[b"fLaC", &[0; 22], &[md5; 16], tags]);
        assert_eq!(flac(9, b"one"), flac(9, b"another, longer"));
        assert_ne!(flac(9, b"one"), flac(8, b"one"));
        assert_ne!(flac(0, b"one"), flac(0, b"two")); // no MD5 in it
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn four_stems_give_the_music_too_and_two_still_work() {
        let root = folder("four");
        let (mine, old) = (root.join("mine"), root.join("old"));
        touch(&old, &["vocals.wav", "no_vocals.wav"]);
        let stems = stems_of(&[mine.clone(), old.clone()]);
        assert_eq!(stems["vocals"], old.join("vocals.wav"));
        assert_eq!(stems["instrumental"], old.join("no_vocals.wav"));

        touch(&mine, &["vocals.flac", "drums.flac", "bass.flac", "other.flac"]);
        let stems = stems_of(&[mine.clone(), old]);
        assert_eq!(stems["vocals"], mine.join("vocals.flac"));
        assert_eq!(stems["instrumental"], mine.join(music::MUSIC));
        assert_eq!(stems.len(), 5);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn the_stems_the_user_made_are_found_beside_the_song() {
        let root = folder("sidecar");
        let made = root.join("separated").join("htdemucs").join("song");
        touch(&made, &["vocals.wav"]);
        assert_eq!(sidecar_dirs(&root.join("song.mp3")), vec![made]);
        assert!(sidecar_dirs(&root.join("another.mp3")).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn the_best_model_goes_first_wherever_it_is() {
        let root = folder("best");
        let (cache, song) = (root.join("cache"), root.join("song.mp3"));
        let four = ["vocals.flac", "drums.flac", "bass.flac", "other.flac"];
        touch(&cache, &four);
        let separated = root.join("separated");
        touch(&separated.join(MODEL).join("song"), &four);
        let of = |name: &str| stems_of(&stem_dirs(&cache, &song))[name].clone();
        assert_eq!(of("vocals"), cache.join("vocals.flac"));

        let mine = separated.join(BEST).join("song");
        touch(&mine, &four);
        assert_eq!(of("drums"), mine.join("drums.flac"));
        touch(&cache.join(BEST), &four);
        assert_eq!(of("drums"), cache.join(BEST).join("drums.flac"));
        assert_eq!(of("instrumental"), cache.join(BEST).join(music::MUSIC));
        assert!(stem_in(&cache, "drums").is_some()); // the others are kept
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn four_stems_replace_two_and_nothing_is_kept_of_an_unfinished_one() {
        let root = folder("keep");
        let (made, kept) = (root.join("made"), root.join("kept"));
        touch(&kept, &["vocals.flac", "no_vocals.flac"]);
        touch(&made, &["vocals.flac", "drums.flac", "bass.flac"]);
        assert!(keep(&made, &kept).is_err());
        assert!(stem_in(&kept, "drums").is_none() && stem_in(&kept, "no_vocals").is_some());
        touch(&made, &["other.flac"]);
        keep(&made, &kept).unwrap();
        assert!(STEMS.iter().all(|name| stem_in(&kept, name).is_some()));
        assert!(stem_in(&kept, "no_vocals").is_none());
        let _ = fs::remove_dir_all(&root);
    }
}
