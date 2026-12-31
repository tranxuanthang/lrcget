//! Optional (`use_yaml_lyrics`): the `{song}.yaml` beside each audio file is the song's lyrics.
//! The database only keeps a copy of it, for the filters, search and exports.

use crate::persistent_entities::PersistentTrack;
use crate::{db, export, lyricsfile};
use anyhow::{Context, Result};
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

type Stamp = (SystemTime, u64);

/// The YAMLs already read, so an unchanged one isn't opened again.
static SEEN: LazyLock<Mutex<HashMap<(i64, PathBuf), Stamp>>> = LazyLock::new(Default::default);

#[derive(Default, Debug)]
pub struct Refreshed {
    /// Tracks whose lyrics are different now
    pub changed: Vec<i64>,
    /// YAMLs that can't be used; the lyrics in the database stay
    pub errors: Vec<String>,
}

pub fn forget() {
    SEEN.lock().unwrap().clear();
}

/// Bring in the YAMLs that changed. `only`: just this track. `keep`: a folder for the
/// database's lyrics that a different YAML replaces.
pub fn refresh(only: Option<i64>, keep: Option<&Path>, conn: &Connection) -> Result<Refreshed> {
    let mut out = Refreshed::default();
    if !db::get_config(conn)?.use_yaml_lyrics {
        return Ok(out);
    }
    let tracks = {
        let mut statement =
            conn.prepare("SELECT id, file_path FROM tracks WHERE ?1 IS NULL OR id = ?1")?;
        let rows = statement.query_map([only], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<(i64, String)>>>()?
    };

    let tx = conn.unchecked_transaction()?;
    let mut read = Vec::new();
    for (id, file_path) in tracks {
        let Ok(path) = export::build_sidecar_path(&file_path, "yaml") else {
            continue;
        };
        let Ok(info) = std::fs::metadata(&path) else {
            continue; // no YAML: the database's lyrics
        };
        let stamp = (info.modified()?, info.len());
        let key = (id, path);
        if SEEN.lock().unwrap().get(&key) == Some(&stamp) {
            continue;
        }
        match bring_in(id, &key.1, keep, &tx) {
            Ok(true) => out.changed.push(id),
            Ok(false) => {}
            Err(error) => out
                .errors
                .push(format!("Can't use {}: {error:#}", key.1.display())),
        }
        read.push((key, stamp));
    }
    tx.commit()?;
    SEEN.lock().unwrap().extend(read);
    Ok(out)
}

fn bring_in(id: i64, path: &Path, keep: Option<&Path>, conn: &Connection) -> Result<bool> {
    let text = std::fs::read_to_string(path)?;
    let text = text.trim_start_matches('\u{feff}').trim();
    lyricsfile::parse_lyricsfile(text)?;

    let track = db::get_track_by_id(id, conn)?;
    let old = track.lyricsfile.as_deref().unwrap_or("").trim();
    if old == text {
        return Ok(false);
    }
    if let (Some(folder), false) = (keep, old.is_empty()) {
        std::fs::create_dir_all(folder)?;
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        std::fs::write(folder.join(format!("{stem} [{id}].yaml")), old)
            .context("the lyrics in the database couldn't be kept")?;
    }
    upsert(&track, text, conn)?;
    Ok(true)
}

/// Save a track's lyrics: in its YAML first when that's what counts, then in the database.
pub fn store(track: &PersistentTrack, content: &str, conn: &Connection) -> Result<()> {
    if db::get_config(conn)?.use_yaml_lyrics {
        export::write_lyricsfile_sidecar(&track.file_path, content)?;
    }
    upsert(track, content, conn)
}

fn upsert(track: &PersistentTrack, content: &str, conn: &Connection) -> Result<()> {
    db::upsert_lyricsfile_for_track(
        track.id,
        &track.title,
        &track.album_name,
        &track.artist_name,
        track.duration,
        content,
        conn,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn yaml(line: &str) -> String {
        format!("version: \"1.0\"\nmetadata:\n  title: T\n  artist: A\n  instrumental: false\n  progress_color: \"#fff\"\nlines:\n  - text: {line}\n    start_ms: 1000\n")
    }

    #[test]
    fn the_yaml_wins_only_when_enabled() {
        let folder = std::env::temp_dir().join(format!("lrcget-yaml-{}", std::process::id()));
        let kept = folder.join("kept");
        std::fs::create_dir_all(&folder).unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate_for_tests(&mut conn);
        conn.execute_batch(
            "INSERT INTO artists (id, name) VALUES (1, 'A');
             INSERT INTO albums (id, name, artist_id, album_artist_name) VALUES (1, 'B', 1, 'A');",
        )
        .unwrap();
        let audio = folder.join("song.flac");
        conn.execute(
            "INSERT INTO tracks (id, file_path, file_name, title, album_id, artist_id, duration) VALUES (1, ?1, 'song.flac', 'T', 1, 1, 9.0)",
            [audio.to_str().unwrap()],
        )
        .unwrap();
        let file = folder.join("song.yaml");
        let lyrics = |conn: &Connection| db::get_track_by_id(1, conn).unwrap().lyricsfile;

        // off: the YAML is neither read nor written
        let track = db::get_track_by_id(1, &conn).unwrap();
        store(&track, &yaml("database"), &conn).unwrap();
        assert!(!file.exists());
        std::fs::write(&file, yaml("from the file")).unwrap();
        assert!(refresh(None, None, &conn).unwrap().changed.is_empty());

        // on: it replaces the database's, which is kept
        db::set_use_yaml_lyrics_config(true, &conn).unwrap();
        assert_eq!(refresh(None, Some(&kept), &conn).unwrap().changed, vec![1]);
        assert!(lyrics(&conn).unwrap().contains("from the file"));
        let old = std::fs::read_to_string(kept.join("song [1].yaml")).unwrap();
        assert!(old.contains("database"));
        assert!(refresh(None, None, &conn).unwrap().changed.is_empty());

        // edited by hand
        std::fs::write(&file, yaml("edited by hand, longer")).unwrap();
        assert_eq!(refresh(Some(1), None, &conn).unwrap().changed, vec![1]);

        // broken: said once, and the last good lyrics stay
        std::fs::write(&file, "lines: [").unwrap();
        assert_eq!(refresh(None, None, &conn).unwrap().errors.len(), 1);
        assert!(refresh(None, None, &conn).unwrap().errors.is_empty());
        assert!(lyrics(&conn).unwrap().contains("edited by hand"));

        // saving writes both
        store(&track, &yaml("saved"), &conn).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().contains("saved"));
        assert!(lyrics(&conn).unwrap().contains("saved"));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
