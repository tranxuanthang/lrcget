use crate::{lyricsfile::INSTRUMENTAL_LRC, parser::lrc::parse_lrc};
use anyhow::Result;
use lofty::error::LoftyError;
use lofty::file::{AudioFile, FileType, TaggedFile, TaggedFileExt};
use lofty::read_from_path;
use lofty::tag::{Accessor, ItemKey, TagType};
use std::path::Path;
use thiserror::Error;

/// Track metadata extracted from audio file tags
#[derive(Debug, Clone)]
pub struct TrackMetadata {
    pub file_path: String,
    pub file_name: String,
    pub title: String,
    pub album: String,
    pub artist: String,
    pub album_artist: String,
    pub duration: f64,
    pub track_number: Option<u32>,
}

/// Lyrics information from sidecar files or embedded FLAC tags.
#[derive(Debug, Clone, Default)]
pub struct LyricsInfo {
    pub txt_lyrics: Option<String>,
    pub lrc_lyrics: Option<String>,
}

/// Errors that can occur during metadata extraction
#[derive(Error, Debug)]
pub enum MetadataError {
    #[error("Cannot parse metadata from `{path}`: {source}")]
    ParseFailed { path: String, source: LoftyError },

    #[error("Missing required field `{field}` in `{path}`")]
    MissingField { field: String, path: String },

    #[error("No primary tag found in `{path}`")]
    NoPrimaryTag { path: String },
}

impl TrackMetadata {
    /// Extract metadata from an audio file path
    pub fn from_path(path: &Path) -> Result<Self, MetadataError> {
        Self::from_tagged_file(path, &read_audio(path)?)
    }

    fn from_tagged_file(path: &Path, tagged_file: &TaggedFile) -> Result<Self, MetadataError> {
        let file_path = path.display().to_string();
        let file_name = path
            .file_name()
            .and_then(|f| f.to_str())
            .map(|s| s.to_owned())
            .unwrap_or_default();

        let tag = tagged_file
            .primary_tag()
            .ok_or_else(|| MetadataError::NoPrimaryTag {
                path: file_path.clone(),
            })?;

        let properties = tagged_file.properties();

        // Extract required fields
        let title = tag
            .title()
            .ok_or_else(|| MetadataError::MissingField {
                field: "title".to_string(),
                path: file_path.clone(),
            })?
            .to_string();

        let album = tag
            .album()
            .ok_or_else(|| MetadataError::MissingField {
                field: "album".to_string(),
                path: file_path.clone(),
            })?
            .to_string();

        let artist = tag
            .artist()
            .ok_or_else(|| MetadataError::MissingField {
                field: "artist".to_string(),
                path: file_path.clone(),
            })?
            .to_string();

        // Album artist is optional, fallback to artist
        let album_artist = tag
            .get_string(lofty::tag::ItemKey::AlbumArtist)
            .map(|s| s.to_string())
            .unwrap_or_else(|| artist.clone());

        let duration = properties.duration().as_secs_f64();
        let track_number = tag.track();

        Ok(TrackMetadata {
            file_path,
            file_name,
            title,
            album,
            artist,
            album_artist,
            duration,
            track_number,
        })
    }
}

impl LyricsInfo {
    /// Extract lyrics from external files (.txt and .lrc)
    pub fn from_path(path: &Path) -> Self {
        let mut result = LyricsInfo::default();

        // Get file stem (filename without extension)
        let file_stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");

        let parent_path = path.parent().unwrap_or(Path::new("."));

        // Try to read .txt lyrics
        let txt_path = parent_path.join(format!("{}.txt", file_stem));
        if let Ok(content) = std::fs::read_to_string(&txt_path) {
            result.txt_lyrics = Some(content);
        }

        // Try to read .lrc lyrics
        let lrc_path = parent_path.join(format!("{}.lrc", file_stem));
        if let Ok(content) = std::fs::read_to_string(&lrc_path) {
            result.lrc_lyrics = Some(content);
        }

        result
    }
}

fn read_audio(path: &Path) -> Result<TaggedFile, MetadataError> {
    read_from_path(path).map_err(|source| MetadataError::ParseFailed {
        path: path.display().to_string(),
        source,
    })
}

/// Convenience function to extract both metadata and lyrics
pub fn extract_track_info(path: &Path) -> Result<(TrackMetadata, LyricsInfo), MetadataError> {
    let tagged_file = read_audio(path)?;
    let metadata = TrackMetadata::from_tagged_file(path, &tagged_file)?;
    let mut lyrics = LyricsInfo::from_path(path);

    if lyrics.lrc_lyrics.is_none() && tagged_file.file_type() == FileType::Flac {
        if let Some(tag) = tagged_file.tag(TagType::VorbisComments) {
            lyrics.lrc_lyrics = tag
                .get_string(ItemKey::Lyrics)
                .filter(|text| {
                    text.trim().eq_ignore_ascii_case(INSTRUMENTAL_LRC)
                        || !parse_lrc(text).timed_lines.is_empty()
                })
                .map(str::to_owned);
            if lyrics.txt_lyrics.is_none() {
                lyrics.txt_lyrics = tag
                    .get_string(ItemKey::UnsyncLyrics)
                    .filter(|text| !text.trim().is_empty())
                    .map(str::to_owned);
            }
        }
    }

    Ok((metadata, lyrics))
}

/// Check if a file is an instrumental based on lyrics content
pub fn is_instrumental_lyrics(lrc_lyrics: &Option<String>) -> bool {
    match lrc_lyrics {
        Some(lyrics) => {
            // Check for instrumental tag
            let re = regex::Regex::new(r"\[au:\s*instrumental\]").unwrap();
            re.is_match(lyrics)
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::{config::WriteOptions, flac::FlacFile};
    use std::{fs, path::PathBuf};

    const SYNCED: &str = "[00:01.00]First line\n[00:03.50]Second line";
    const PLAIN: &str = "First line\nSecond line";

    struct FlacFixture(PathBuf);

    impl FlacFixture {
        fn new(synced: &str, plain: &str) -> Self {
            let directory =
                std::env::temp_dir().join(format!("lrcget-import-{:016x}", fastrand::u64(..)));
            fs::create_dir(&directory).unwrap();
            let fixture = Self(directory.join("song.flac"));
            fs::write(
                &fixture.0,
                include_bytes!("../../tests/fixtures/embedding.flac"),
            )
            .unwrap();
            let mut flac =
                FlacFile::read_from(&mut fs::File::open(&fixture.0).unwrap(), Default::default())
                    .unwrap();
            let tags = flac.vorbis_comments_mut().unwrap();
            tags.insert("ARTIST".to_owned(), "Artist".to_owned());
            tags.insert("ALBUM".to_owned(), "Album".to_owned());
            tags.insert("LYRICS".to_owned(), synced.to_owned());
            tags.insert("UNSYNCEDLYRICS".to_owned(), plain.to_owned());
            flac.save_to_path(&fixture.0, WriteOptions::default())
                .unwrap();
            fixture
        }
    }

    impl Drop for FlacFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0.parent().unwrap());
        }
    }

    #[test]
    fn imports_embedded_flac_lyrics_and_prefers_sidecars() {
        let fixture = FlacFixture::new(SYNCED, PLAIN);
        let (_, lyrics) = extract_track_info(&fixture.0).unwrap();
        assert_eq!(lyrics.lrc_lyrics.as_deref(), Some(SYNCED));
        assert_eq!(lyrics.txt_lyrics.as_deref(), Some(PLAIN));

        fs::write(fixture.0.with_extension("lrc"), "[00:02.00]Sidecar").unwrap();
        let (_, lyrics) = extract_track_info(&fixture.0).unwrap();
        assert_eq!(lyrics.lrc_lyrics.as_deref(), Some("[00:02.00]Sidecar"));
        assert_eq!(lyrics.txt_lyrics, None);

        fs::remove_file(fixture.0.with_extension("lrc")).unwrap();
        fs::write(fixture.0.with_extension("txt"), "Sidecar text").unwrap();
        let (_, lyrics) = extract_track_info(&fixture.0).unwrap();
        assert_eq!(lyrics.lrc_lyrics.as_deref(), Some(SYNCED));
        assert_eq!(lyrics.txt_lyrics.as_deref(), Some("Sidecar text"));
    }

    #[test]
    fn falls_back_to_plain_flac_lyrics_without_valid_timestamps() {
        let fixture = FlacFixture::new("[invalid]Not timed", PLAIN);
        let (_, lyrics) = extract_track_info(&fixture.0).unwrap();
        assert_eq!(lyrics.lrc_lyrics, None);
        assert_eq!(lyrics.txt_lyrics.as_deref(), Some(PLAIN));
    }

    #[test]
    fn imports_embedded_flac_instrumental_marker() {
        let fixture = FlacFixture::new(INSTRUMENTAL_LRC, "");
        let (_, lyrics) = extract_track_info(&fixture.0).unwrap();
        assert!(is_instrumental_lyrics(&lyrics.lrc_lyrics));
        assert_eq!(lyrics.txt_lyrics, None);
    }
}
