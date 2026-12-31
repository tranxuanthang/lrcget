# LRCGET Tauri Architecture

## Architecture Overview

**Stack:** Tauri v2 (Rust) + SQLite + Kira audio + LRCLIB API

**Patterns:**
| Pattern | Implementation |
|---------|---------------|
| State | Global `AppState` with `Mutex<Connection>` and `Mutex<Player>` |
| DB Access | `ServiceAccess` trait on `AppHandle` for read/write operations |
| Events | Async backend→frontend via `app.emit()` |
| Commands | All FFI in `main.rs`, organized by domain |
| Scanning | Single-pass streaming with batch processing (100 files) |
| Export | Optional TXT/LRC/embedded export after library/album/artist bulk Download; shared manual writers |

**Key Dependencies:** `tauri`, `rusqlite`+`rusqlite_migration`, `lofty`, `kira`, `reqwest`, `rayon`, `xxhash-rust`, `regex` (for LRC parsing), `charabia` (international word segmentation)

**Word Segmentation Command:** `segment_words(text)` in `main.rs` uses Charabia's segmenter (`Segment::segment_str`) and then applies language-agnostic post-processing: segments containing at least one letter/number are kept as tokens, while separator-only segments (spaces/punctuation/symbols) are merged into adjacent tokens. Hangul is not sent through that syllable split: a Hangul word stays intact, including its punctuation, and breaks only on spaces. Mixed lines still send the non-Hangul chunks through Charabia.

## Project Structure

```
src-tauri/
├── src/
│   ├── main.rs              # Entry point, Tauri commands, WebDriver plugin wiring
│   ├── state.rs             # AppState, ServiceAccess trait
│   ├── db.rs                # SQLite operations, migrations
│   ├── library.rs           # High-level library API
│   ├── decoder.rs           # Symphonia-based audio slice decoder (mono f32)
│   ├── vocal_stem.rs        # Demucs vocal-stem lookup/separation for the V2 editor
│   ├── singing.rs           # Microphone takes and the times of their lines
│   ├── cue_align.rs         # Beats marked by hand vs. the stems: suggested type, exact times
│   ├── cue_preview.rs       # Live UDP preview of the light-cue editor on HyperHDR
│   ├── waveform.rs          # Colored waveform of the light-cue editor
│   ├── light_cues.rs        # Light-cue files for HyperHDR: folder setting, load/save, 4-stem Demucs, beat detection
│   ├── scanner/             # Incremental file scanning (NEW)
│   │   ├── scan.rs          # Single-pass streaming scanner
│   │   ├── hasher.rs        # xxhash3 content hashing
│   │   ├── metadata.rs      # Audio metadata extraction
│   │   └── models.rs        # ScanResult, ScanProgress
│   ├── parser/              # File format parsers
│   │   └── lrc.rs           # LRC lyrics parser (replaces lrc crate)
│   ├── word_segmentation.rs # Charabia-based tokenization + separator-merging logic/tests
│   ├── export.rs            # Manual sidecar/embed export helpers
│   ├── lyricsfile.rs        # YAML lyricsfile helpers
│   ├── player.rs            # Kira audio playback
│   ├── persistent_entities.rs # Track/Album/Artist structs
│   ├── utils.rs             # Text normalization
│   └── lrclib/              # LRCLIB API client
│       ├── search.rs        # GET /api/search
│       ├── get.rs           # GET /api/get
│       ├── get_by_id.rs     # GET /api/get/{id}
│       ├── publish.rs       # POST /api/publish (with PoW)
│       ├── flag.rs          # POST /api/flag (with PoW)
│       └── challenge_solver.rs # SHA256 proof-of-work
├── migrations/              # SQL files (v1-v18), rusqlite_migration
└── Cargo.toml / tauri.conf.json
```

## Core Components

### State Management (`state.rs`)

```rust
struct AppState {
    db: Mutex<Option<Connection>>,           // SQLite
    player: Mutex<Option<Player>>,           // Kira audio
    queued_notifications: Mutex<Vec<Notify>>,
}

trait ServiceAccess {
    fn db<F, T>(&self, f: F) -> T;      // Read-only
    fn db_mut<F, T>(&self, f: F) -> T;  // Mutable
}
```

### Database Schema (v10)

**Tables:**
| Table | Purpose |
|-------|---------|
| `directories` | Watched music paths |
| `library_data` | Init flag (single row) |
| `config_data` | Settings (embed, skip flags, theme, LRCLIB instance) |
| `artists` | name, name_lower (search) |
| `albums` | name, album_artist_name, image_path |
| `tracks` | file_path, title, duration, lrc_lyrics, txt_lyrics |
| `lyricsfiles` | Persisted YAML lyrics (decoupled from tracks). Contains track metadata (title, album, artist, duration), presence fields (`has_plain_lyrics`, `has_synced_lyrics`, `has_word_synced_lyrics`, `instrumental`), and optional LRCLIB source fields (`lrclib_instance`, `lrclib_id`). `track_id` is NULL for standalone LRCLIB lyrics without local track association. |

**Migration v8 (scanning):** Added `file_size`, `modified_time`, `content_hash`, `scan_status`

**Migration v9:** Added `lyricsfiles` table with denormalized track metadata

**Migration v10:** Added indexed lyrics-presence booleans on `tracks` (`has_plain_lyrics`, `has_synced_lyrics`, `has_word_synced_lyrics`) used for filtering

**Migration v11:** Added `volume` column to `config_data` for persisting player volume level

**Migration v12:** Added `lrclib_instance` and `lrclib_id` columns to `lyricsfiles` table for tracking remote LRCLIB lyrics sources. Enables editing lyrics from LRCLIB without requiring a local track association.

**Migration v13:** Added `has_plain_lyrics`, `has_synced_lyrics`, `has_word_synced_lyrics`, `instrumental` columns to `lyricsfiles` table. This moves the source of truth for lyrics presence to the `lyricsfiles` table, enabling filtering based on lyricsfile content for both library tracks and standalone LRCLIB lyrics.

**Migration v14:** Recreates the `tracks` table without deprecated lyrics columns (`txt_lyrics`, `lrc_lyrics`, `instrumental`, `has_plain_lyrics`, `has_synced_lyrics`, `has_word_synced_lyrics`). All lyrics data is now stored exclusively in the `lyricsfiles` table. Forces a library reset.

**Migration v15:** Added indexes on `tracks.album_id` and `tracks.artist_id`.

**Migration v16:** Added SQLite FTS5 virtual tables for full-text search:
- `tracks_fts` — indexed `title`, `artist_name`, `album_name` (with `track_id` as UNINDEXED key)
- `albums_fts` — indexed `album_name`, `album_artist_name` (with `album_id` as UNINDEXED key)
- `artists_fts` — indexed `artist_name` (with `artist_id` as UNINDEXED key)
- Backfilled from existing normalized `*_lower` columns.

**Migration v17:** Added `auto_export_enabled` (false), `export_lrc` (true), `export_txt` (false), and `export_embedded` (false) to `config_data`. Shared Download/Export defaults persist through a scoped update, without resetting library data. Ordinary `set_config` leaves these fields untouched.

**Migration v19:** Added `use_yaml_lyrics` BOOLEAN column to `config_data` (default `FALSE`). When on (`yaml_lyrics.rs`), the `{song}.yaml` beside each audio file is the song's lyrics and `lyricsfiles` is only a copy for filters, search and exports: `refresh_yaml_lyrics()` (start, window focus, end of a scan) and `get_track` bring in the files that changed and emit `reload-track-id` and `yaml-lyrics-changed`; saving and downloading write the YAML first. `set_use_yaml_lyrics(enabled)` keeps the database lyrics it replaces in `{app data}/lyrics replaced by YAML`. A YAML that can't be parsed is notified and the last good lyrics stay.

**Migration v18:** Added `spectrogram_visible` BOOLEAN column to `config_data` (default `1`) for persisting the V2 lyrics editor's per-line spectrogram show/hide toggle across app launches.

**Indexes:** All `*_lower` columns + `content_hash`, `scan_status`, `modified_time+file_size` (fingerprint) + lyrics-presence indexes + LRCLIB composite index (`lrclib_instance`, `lrclib_id`)

### File Scanning (`scanner/`)

**ScanResult:** `{ total_files, added, modified, deleted, moved, unchanged, is_initial_scan, duration_ms }`

**ScanProgress:** `{ phase: "discovering"|"updating", progress: f64, files_processed, files_total, message }`

**Process:**
1. Mark existing tracks as "pending" (scan_status=0)
2. Single-pass streaming: discover + process simultaneously
3. Batch size: 100 files
4. Detection modes:
   - **Hash** (default): xxhash3 of first 64KB - detects moves, 100% accurate
   - **Metadata**: mtime+size only - faster, may duplicate on metadata changes
5. Delete remaining "pending" tracks

**Performance:** 100K files HDD ~30-90s faster, SSD ~5-10s faster; Memory ~10MB vs ~200MB old

### FTS5 Search

Library search (tracks, albums, artists) uses SQLite FTS5 virtual tables for tokenized, prefix-matching full-text search. A runtime `fts5_enabled()` check verifies the virtual tables exist; if missing, queries transparently fall back to `LIKE` on `*_lower` columns.

**Virtual Tables:**
| Table | Indexed Columns | Key |
|-------|----------------|-----|
| `tracks_fts` | `title`, `artist_name`, `album_name` | `track_id` (UNINDEXED) |
| `albums_fts` | `album_name`, `album_artist_name` | `album_id` (UNINDEXED) |
| `artists_fts` | `artist_name` | `artist_id` (UNINDEXED) |

**Query Building:** `utils::build_fts_query()` normalizes input (diacritics stripped, punctuation removed, lowercased) and converts each token into a prefix query. Example: `Love Way` → `love* way*`.

**Ordering:** Results are ordered by `rank` (FTS5 relevance) when FTS5 is available; otherwise alphabetical by `*_lower`.

**Sync:** The FTS indexes are kept in sync with the source tables at mutation points:
- **Insert:** `insert_new_track()` inserts into `tracks_fts`; `add_artist_tx()` inserts into `artists_fts`; `add_album_tx()` inserts into `albums_fts`.
- **Delete:** `delete_unprocessed_tracks()` removes pending track IDs from `tracks_fts` and orphaned album/artist IDs from `albums_fts`/`artists_fts`; `clean_library()` clears all three virtual tables.

### Orphaned Lyricsfile Reattachment

When tracks are deleted from the library, their associated `lyricsfiles` records are retained (via `ON DELETE SET NULL`). When the same track is re-added during a library scan, the system automatically reattaches these orphaned lyricsfiles instead of requiring re-import from embedded metadata or sidecar files.

**Matching Criteria:**
- Exact match on normalized `track_artist_name_lower` + `track_title_lower` + `track_album_name_lower`
- Duration must be within ±2 seconds
- Only considers lyricsfiles where `track_id IS NULL` (orphaned)

**Process during `insert_new_track()`:**
1. Extract metadata from audio file
2. Query for matching orphaned lyricsfile via `db::find_orphaned_lyricsfile_tx()`
3. If found: reattach via `db::reattach_lyricsfile_to_track_tx()`, skip embedded lyrics import
4. If not found: proceed with normal embedded/sidecar lyrics import

**Benefits:**
- Preserves lyrics edits when tracks are temporarily removed and re-added
- Avoids redundant re-import from sidecar files
- Works for both previously-deleted tracks and standalone LRCLIB lyrics

### Audio Player (`player.rs`)

```rust
struct Player {
    manager: AudioManager,              // Kira
    sound_handle: Option<StreamingSoundHandle>,
    track: Option<PlayableTrack>,      // Unified type for DB and file-based tracks
    status: PlayerStatus,               // Playing/Paused/Stopped
    progress: f64, duration: f64, volume: f64, playback_speed: f64,
}
```

The player uses `PlayableTrack` to support both library tracks (from database) and arbitrary tracks (from file picker). This enables playback of tracks not present in the library database.

Background loop (40ms) in `main.rs` emits `player-state` event.

Volume persistence:
- Player initializes with volume from `config_data` on startup
- `set_volume()` command updates both the player and persists to config
- Frontend receives volume updates via `player-state` events

Playback speed:
- Player tracks current `playback_speed` and reapplies it when a new track starts
- `set_playback_speed()` command updates the active sound handle rate (clamped 0.5x–2.0x)
- Frontend receives playback speed via `player-state` events

### Export Module (`export.rs`)

Shared lyrics export to sidecar files (`.txt`, `.lrc`) and manual embedded metadata export. Automatic Download export calls the same `export_track` writers after successful internal save. The V2 editor can also write the raw lyricsfile YAML as `{stem}.yaml` beside the audio via `write_lyricsfile_sidecar`; that path does not delete `.txt` or `.lrc` sidecars.

```rust
pub enum ExportFormat {
    Txt,        // Plain text sidecar file
    Lrc,        // Synced LRC sidecar file
    Embedded,   // Embedded in audio metadata (MP3/FLAC)
}

pub struct ExportResult {
    pub format: ExportFormat,
    pub path: Option<PathBuf>,
    pub success: bool,
    pub message: String,
}
```

**Key Functions:**
- `export_track()` - Export a single track to multiple formats
- `export_track_format()` - Export to a specific format
- `write_lyricsfile_sidecar()` - Write the raw lyricsfile YAML next to the audio (`{stem}.yaml`)
- `embed_lyrics()` - Embed lyrics into MP3 (ID3v2 USLT/SYLT) or FLAC (Vorbis comments)

**Note:** Sidecar exports retain their existing semantics: overwrite the selected target and attempt to delete the opposite extension before writing available content. Unavailable formats skip before deletion. Bulk export runs TXT, LRC, then embedded, so both successful sidecar operations normally leave only LRC. Failures do not roll back filesystem changes. Embedded exports use the existing `lofty` MP3/FLAC writers. The shared format boundary reports unsupported extensions as `Skipped` before touching the file. Both manual commands and automatic export use `export_track_with_embed_gate`, reading current `try_embed_lyrics` immediately before each embedded operation (read failures deny embedding). A disabled gate produces a format-level skip, including embed-only batches whose gate was disabled after submission; successful internal downloads retain their success string. Preference submission rejects zero effective formats and ignores embedded-choice updates while the gate is disabled. Supported-writer edge cases remain unchanged: MP3 requires an existing primary tag; FLAC without Vorbis comments currently performs no tag update.

### LRC Parser (`parser/lrc.rs`)

Lightweight LRC (LyRiCs) format parser that replaces the external `lrc` crate. Supports timestamp tags with 1-3 digit precision for milliseconds.

**Problem with `lrc` crate:** The original crate only supported 1-2 digit fractional seconds (centiseconds) and silently ignored lines with 3-digit milliseconds, causing data loss when parsing LRC files like `[01:35.492] Line text`.

**Solution:** Custom parser with flexible timestamp parsing:
- `[mm:ss.x]` - 1 digit = deciseconds (×100ms)
- `[mm:ss.xx]` - 2 digits = centiseconds (×10ms)
- `[mm:ss.xxx]` - 3 digits = milliseconds (×1ms)

```rust
pub struct TimedLine {
    pub timestamp_ms: i64,
    pub text: String,
}

pub struct ParsedLrc {
    pub timed_lines: Vec<TimedLine>,
    pub id_tags: Vec<(String, String)>,
}

pub fn parse_lrc(input: &str) -> ParsedLrc;
pub fn is_instrumental_lrc(input: &str) -> bool;
pub fn format_timestamp(timestamp_ms: i64) -> String;
```

**Features:**
- Multiple timestamps per line: `[00:01.00][00:03.00] Repeated text`
- ID tags: `[ti:Title]`, `[ar:Artist]`, `[au:instrumental]`
- Automatic sorting by timestamp
- Instrumental detection via `[au:instrumental]` marker

**Used by:**
- `lyricsfile.rs` - Parsing embedded LRC lyrics during import
- `export.rs` - Converting LRC to SYLT format for MP3 embedding

### LRCLIB API (`lrclib/`)

**Endpoints:** search, get, get_by_id, publish, flag, request_challenge

**Challenge-Response (publish/flag):**
1. Request challenge → prefix + target hash
2. Solve PoW (SHA256): find nonce where hash(prefix+nonce) < target
3. Submit with token

### Data Entities (`persistent_entities.rs`)

**PersistentTrack:** id, file_path, file_name, title, album_name, artist_name, album_id, artist_id, image_path, track_number, txt_lyrics, lrc_lyrics, lyricsfile, duration, instrumental

**PlayableTrack:** A unified type for playback that works with both database tracks and arbitrary file-based tracks. Used by the `Player` to support:
- Library tracks (from database): `id` is `Some(track_id)`
- File picker tracks: `id` is `None`, metadata provided directly

Implements `From<PersistentTrack>` for seamless conversion from database entities.

**PersistentAlbum:** id, name, artist_name, tracks_count

**PersistentArtist:** id, name, tracks_count

**PersistentConfig:** skip_synced, skip_plain, show_line_count, try_embed, theme_mode, lrclib_instance, volume, use_yaml_lyrics, auto_export_enabled, export_lrc, export_txt, export_embedded

## WebDriver Dev Bridge (`tauri-plugin-webdriver`)

Agent-driven inspection (screenshots, DOM queries, JS eval, interaction, logs) via a [W3C WebDriver](https://www.w3.org/TR/webdriver/) server, provided by [tauri-plugin-webdriver](https://github.com/Choochmeque/tauri-plugin-webdriver).

- **Debug builds only**: the dependency lives under `[target.'cfg(debug_assertions)'.dependencies]` in `Cargo.toml`, and the plugin is registered with `#[cfg(debug_assertions)] let builder = builder.plugin(tauri_plugin_webdriver::init());` in `main.rs`. Release builds have no server and no plugin code.
- **Transport**: HTTP server on `127.0.0.1:4445` (override with `TAURI_WEBDRIVER_PORT` env var or `init_with_port`). Drive it with any W3C WebDriver client (Selenium, WebdriverIO, `fantoccini`).
- **Linux backend**: WebKitGTK native APIs (`webkit_web_view_get_snapshot` for screenshots, `evaluate_javascript_future` for scripts) — compositor-independent, works on X11 and any Wayland compositor. Element screenshots are a full-webview snapshot after `scrollIntoView` (no pixel crop on Linux).
- **No custom IPC commands**: unlike the previous tauri-agent-tools bridge, nothing is added to the `invoke_handler` list, so there is no debug/release duplication to keep in sync.
- **How to run and use it** (launch recipe, session flow, caveats): see *"Inspecting a running dev build"* in the root `AGENTS.md`.

## Commands

### Library
| Command | Description |
|---------|-------------|
| `scan_library(use_hash?)` | Incremental scan. Emits `scan-progress`, `scan-complete` |
| `uninitialize_library()` | Clear all library data |

### Data Queries
| Command | Returns |
|---------|---------|
| `get_track(s/ids)(search_query?)` | `PersistentTrack` (includes joined `lyricsfile`) |
| `get_album(s/ids)(search_query?)` | `PersistentAlbum` |
| `get_artist(s/ids)(search_query?)` | `PersistentArtist` |
| `get_album_tracks/ids()` | Filtered tracks |
| `get_artist_tracks/ids()` | Filtered tracks |

Search across all three entity types uses SQLite FTS5 (via `tracks_fts`, `albums_fts`, `artists_fts`). Results are ordered by FTS5 `rank` (relevance). A runtime `fts5_enabled()` check falls back to `LIKE` queries on `*_lower` columns if the virtual tables are unavailable.

### Lyrics
| Command | Purpose |
|---------|---------|
| `download_lyrics(track_id, auto_export?)` | Download from LRCLIB and save internally. Optional explicit `{ plainText, syncedLrc, embedIntoTrack }` batch snapshot enables TXT/LRC/embedded export after save; empty selections are rejected before downloading. Returns the existing string, appending ordered export outcomes/errors after save. Omitted options preserve internal-only behavior. |
| `retrieve_lyrics/by_id()` | Get raw LRCLIB response |
| `search_lyrics()` | Search LRCLIB database |
| `apply_lyrics()` | Save a selected LRCLIB result into database-backed lyrics storage |
| `prepare_lrclib_lyricsfile(lrclib_id)` | Get or create lyricsfile from LRCLIB. Checks local cache first, fetches from API if needed. Saves to `lyricsfiles` table with `lrclib_instance` + `lrclib_id`. Returns `lyricsfile_id` + content + `exists_in_db` flag. |
| `refresh_lrclib_lyricsfile(lrclib_id)` | Force re-download lyrics from LRCLIB API. Updates existing record in `lyricsfiles` table. Returns refreshed `lyricsfile_id` + content. |
| `save_lyrics(track_id?, lyricsfile_id?, plain?, synced?, lyricsfile?)` | Save lyrics edits. For library tracks: provide `track_id`. For standalone LRCLIB lyrics: provide `lyricsfile_id`. Prefers `lyricsfile` format. |
| `publish_lyrics(title, album, artist, duration, plain?, synced?, lyricsfile?)` | Upload to LRCLIB (with PoW; accepts Lyricsfile-only payloads) |
| `export_lyrics(track_id, formats, lyricsfile?)` | Manual export to `.txt`, `.lrc`, or embedded tags |
| `write_lyricsfile_sidecar(track_id?, file_path?, lyricsfile)` | Write `{stem}.yaml` next to the song (library track lookup or explicit file path) |
| `export_track_lyrics(track_id, formats)` | Export single track, returns summary for mass export |
| `get_track_ids_with_lyrics()` | Get all track IDs that have lyrics for mass export |
| `flag_lyrics()` | Report to LRCLIB (with PoW) |
| `find_matching_tracks(title, album, artist, duration?)` | Find local tracks matching LRCLIB metadata (for My LRCLIB edit flow) |
| `get_audio_metadata(filePath)` | Extract metadata from audio file (for file picker) |
| `prepare_search_query(title)` | Prepare search query by removing brackets and normalizing |

### Playback & Config
- `play_track(track_id?, file_path?, title?, album_name?, artist_name?, album_artist_name?, duration?)` - Unified playback for both library tracks (via `track_id`) and file-based tracks (via `file_path` with metadata)
- `pause/resume_track()`, `seek_track()`, `stop_track()`, `set_volume()` (persists volume to config), `set_playback_speed()`
- `get_audio_slice(file_path, start_ms, end_ms)` - Returns `{samples: Vec<f32>, sampleRate: u32}` (camelCase). Decodes a mono-downmixed slice.
- `get_vocal_stem(file_path)` - Returns an existing `vocals.wav` path from the app cache or a Demucs sidecar next to the song, else `null`
- `separate_vocals(file_path)` - Runs `demucs --shifts=4 --two-stems=vocals` if no stem exists yet; returns the `vocals.wav` path. Output is stored under `{app_cache}/vocal-stems/{hash}/htdemucs/vocals.wav`
- `set_spectrogram_visible(visible)`
- `get/set_directories()`, `get/set_config()`, `get_init()`
- `set_export_preferences(auto_export_enabled?, export_lrc?, export_txt?, export_embedded?, skip_tracks_with_synced_lyrics?, skip_tracks_with_plain_lyrics?)` updates only supplied fields in `config_data` and returns config. Download atomically supplies its existing skip flags, toggle, and effective format selections; manual Export supplies shared formats only. Hidden/omitted fields and unrelated settings survive.
- Volume is loaded from config on startup and auto-saved when changed via `set_volume()`
- `open_devtools()`, `drain_notifications()`

## Events (Backend → Frontend)

| Event | Payload | Purpose |
|-------|---------|---------|
| `scan-progress` | `{ phase, progress, filesProcessed, filesTotal, message }` | Real-time scan updates |
| `scan-complete` | `{ totalFiles, added, modified, deleted, moved, unchanged, isInitialScan, durationMs }` | Scan finished |
| `player-state` | Player status | Playback updates (40ms loop) |
| `reload-track-id` | track_id | Request refresh |
| `publish-lyrics-progress` | Status | Publishing updates |
| `flag-lyrics-progress` | Status | Flagging updates |


## Configuration

**tauri.conf.json:** Window 1024x768 min, CSP for asset protocol + media

**Cargo.toml:** Rust 2021, Tauri v2 (dialog, shell, global-shortcut, os plugins)

## Track Matching (`find_matching_tracks`)

Backend command for finding local tracks that match LRCLIB metadata. Uses `prepare_input()` normalization for case-insensitive matching.

**Algorithm:**
1. **Strong Match**: Title + Artist + Album match (via `prepare_input()` normalization) AND duration within ±2 seconds (if provided)
2. **Partial Match**: Title matches, returned if no strong matches found

**Types:**
```rust
enum MatchQuality { Strong, Partial }
struct MatchingTrack {
    #[serde(flatten)]
    track: PersistentTrack,
    match_quality: MatchQuality,
}
```

**DB Function:** `db::find_tracks_by_metadata()` searches using normalized `*_lower` columns for case-insensitive matching.

**Note:** The frontend currently uses a simpler approach with `get_tracks` + client-side filtering in `AssociateTrackModal.vue`.

## Audio Slice Decoding (`decoder.rs`)

Standalone Symphonia-based decoder that extracts mono f32 samples for a `[start_ms, end_ms)` window of any audio file the codebase already supports (via Symphonia's `all` features). Used by the V2 editor spectrogram.

**Process:**
1. Open file, probe format (extension hint), get default track
2. Seek to `start_ms` using `SeekMode::Accurate` (best-effort; some codecs may land at the nearest packet boundary)
3. Decode packets; for each packet, downmix all channels via average to mono and convert to f32 via Symphonia's `SampleBuffer<f32>` (auto-handles source sample formats)
4. Skip samples before `start_ms` and stop once `end_ms` is reached, using `packet.ts` to align
5. Return `AudioSlice { samples: Vec<f32>, sample_rate: u32 }`

**Errors:** `DecoderError` enum covers file open, Symphonia errors, missing-default-track, missing-sample-rate, invalid range.

**Performance:** Decoding a 5-second slice typically runs in ~30-50ms. The command wraps the decode in `tokio::spawn_blocking` to keep the async executor responsive.

### Vocal Stem Separation (`vocal_stem.rs`)

Runs the system-installed Demucs CLI to produce a vocal stem for the V2 lyrics editor.

**Lookup order:**
1. App cache: `{app_cache}/vocal-stems/{content-hash-size-mtime}/htdemucs/**/vocals.wav`
2. Sidecar from a previous manual Demucs run: `{song_dir}/separated/{model}/{stem}/vocals.wav`

**Separation:** `demucs --shifts=4 --two-stems=vocals -o {cache_dir} {file}` (falls back to `python -m demucs` / `py -m demucs` if `demucs` is not on PATH). Existing stems are returned without re-running. Concurrent jobs for the same cache dir are rejected.

## Audio Metadata Extraction (`get_audio_metadata`)

Extracts metadata from an audio file path using the existing scanner logic. Used by the file picker in the track association flow.

**Returns:**
```rust
struct AudioMetadataResponse {
    file_path: String,
    file_name: String,
    title: String,
    album: String,
    artist: String,
    album_artist: String,
    duration: f64,
    track_number: Option<u32>,
}
```

**Implementation:** Reuses `scanner::metadata::TrackMetadata::from_path()` from the scanning module.

## Search Query Preparation (`prepare_search_query`)

Prepares a search query from track title by:
1. Removing content inside `()` and `[]` brackets (including the brackets)
2. Applying `prepare_input()` normalization (lowercase, secular normalization, special char removal, whitespace collapsing)

**Example:**
- Input: `title="Love The Way You Lie (Remix) [Explicit]"`
- Output: `"love the way you lie"`

Used by `AssociateTrackModal.vue` to prefill the search input when associating LRCLIB tracks with local tracks.

## Notes

- **Lyrics Storage:** `lyricsfiles` table remains the source of truth. The shared confirmed library/album/artist Download popup can opt into TXT/LRC/embedded export after save; all other save paths remain manual export. Automatic export parses the just-saved snapshot without holding the DB lock during file I/O, and failures remain text in the successful download response. The `tracks` table no longer contains `txt_lyrics` or `lrc_lyrics` columns as of migration v14.
- **Filtering Source of Truth:** Lyrics filters use `lyricsfiles.has_*_lyrics` booleans (via LEFT JOIN with COALESCE)
- **Instrumental:** `[au: instrumental]` marker in lrc_lyrics, stored as `instrumental = true` in lyricsfiles table
- **Security:** PoW for LRCLIB writes, user-agent in requests, DB in app_data_dir

## Deprecated Code Cleanup

The following deprecated functions were removed from `db.rs` (no longer used):
- `set_track_lyrics_presence()` / `set_track_lyrics_presence_tx()` - No-ops after presence fields moved to `lyricsfiles` table
- `update_track_synced_lyrics()` - Replaced by `upsert_lyricsfile_for_track()`
- `update_track_plain_lyrics()` - Replaced by `upsert_lyricsfile_for_track()`
- `update_track_null_lyrics()` - Replaced by `delete_lyricsfile_by_track_id()`
- `update_track_instrumental()` - Replaced by `upsert_lyricsfile_for_track()` with instrumental lyricsfile content
- `derive_lyrics_presence_from_legacy()` - No longer needed; presence is calculated from lyricsfile content via `lyrics_presence_from_lyricsfile()`

**Scanning Changes:**
- `insert_track_from_metadata_tx()` no longer stores `txt_lyrics`, `lrc_lyrics`, `instrumental`, or presence fields in the `tracks` table
- Embedded lyrics are now exclusively stored in the `lyricsfiles` table via `upsert_lyricsfile_for_track_tx()`
- The tracks table schema for new databases (post-reset) will not include these deprecated columns

**Migration v14:** Uses `ALTER TABLE DROP COLUMN` (SQLite 3.35.0+) to remove deprecated columns: `txt_lyrics`, `lrc_lyrics`, `instrumental`, `has_plain_lyrics`, `has_synced_lyrics`, `has_word_synced_lyrics`. Drops related indexes and forces a library reset.

### Light Cues (`light_cues.rs`)

Per-song beat sequences for HyperHDR, played back by the user's youtube-music `light-cues` plugin (which matches files by artist, title and duration and sends them over UDP).

- **Folder setting:** `light-cues.json` in the app config dir (`{ "folder": ... }`), not SQLite. Commands `get_light_cues_folder` / `set_light_cues_folder`.
- **Files:** `{artist} - {title}.json` in that folder (Windows-forbidden characters → `_`). `load_light_cues` returns the raw JSON (or `null`), `save_light_cues` validates and pretty-prints it, `has_light_cues` says whether the file has at least one section (for the bulb in the track list). Format: `{ version: 1, artist, title, album?, duration?, videoIds?, offset?, sections: [{ start, end, source, beats: [seconds] }] }`; unknown top-level fields are kept by the editor. `recorded: [{ t, len }]` holds beats recorded in the editor that are not in a section yet; players ignore it. A section with `source: "blackout"` turns the lamps off completely and has no beats; players send it as a `window` with `"blackout": true`.
- **Stems:** `light_cues::stem()` runs a full 4-stem `htdemucs` separation (drums/bass/other/vocals) into `app_cache_dir/cue-stems/<cache_key>/`, sharing `vocal_stem`'s job lock and Demucs runner (`run_demucs_with`). For `vocals` an existing lyrics-editor vocal stem is reused.
- **Stem listing:** `get_cue_stems(filePath)` returns the stems already on disk (`drums`, `bass`, `other`, `vocals` from the cue cache; `vocals`/`instrumental` from the lyrics editor's 2-stem cache) without separating; `separate_cue_stems(filePath)` runs the 4-stem separation and returns the same map.
- **Beats:** `generate_cue_beats(filePath, source, start, end, sensitivity?)` decodes the section of the chosen stem with `decoder::decode_slice` and runs an energy-rise onset detector (5 ms RMS envelope, rise over 10 ms, peaks over a ±150 ms adaptive mean, minimum gap per source); `refine_onset` then finds the exact start with 6 ms windows (1-3 ms error on synthetic hits). Sources: `kick` (drums stem low-passed at 150 Hz), `drums`, `bass` (300 Hz low-pass), `vocals`, `other`, `mix` (original file, 150 Hz low-pass).

### Sung Takes (`singing.rs`, `python/sing_align.py`)

For the editor's Sing tab. The song plays while the microphone (cpal) is recorded, and each take knows where in the song it was.

- **Commands:** `list_microphones`, `start_take` (the track must be loaded in the player), `stop_take`, `list_takes`, `delete_take`, `time_sung_lines`, `hear_sung_phrases`, `time_lines_by_stem` (each line on its own, in its piece of the vocal stem), `measure_tap_delay`, `get_sung_lyrics`, `save_sung_lyrics`. **Events:** `take-level` (loudness, in song seconds) and `take-ended` (paused, moved or ended: call `stop_take` to get the take).
- **Exact start:** `Player::cue` (`cue_track`) loads the track again, paused at a position: after a plain seek, about half a second of the old sound is still heard.
- **Lead-in:** `start_take` gets a `plan`: seconds to wait in silence, where the song starts, and from where the microphone is kept. Stopping before that gives no take (null).
- **Taps:** `stop_take` can be given the syllables tapped meanwhile; they are kept in the take's JSON.
- **Files:** WAV + JSON in `{app data}/sung takes/{song}/`, and `sung lyrics.json` with the times found, whose format is the screen's (`secondLyrics.js`). They never leave the computer.
- **Times:** `sing_align.py` (embedded; needs the system Python with torch and torchaudio) places the lines on the take, from its first one on; lines that aren't sung give `null`. Lines that overlap another one are left out easily (one singer can't sing both), and the times the lines have now are a hint. The phrases that are sung, whatever they say, are given too; `hear_sung_phrases` guesses their words with Whisper, if one of its models is already in `~/.cache/whisper`.
- **Delay:** the take, or the taps, are compared with the vocal stem to measure how late the singer was. Without a stem, or if it isn't clear, a usual delay is used and `measured` is false (null for taps).
- **Testing:** in debug builds, `LRCGET_TAKE_FROM_OUTPUT=1` records what the computer plays instead of the microphone.

### Light Cue Matching (`cue_align.rs`)

`match_cue_beats(filePath, sections: [{ source, beats, lengths }])` returns per section `{ suggestions: [{ source, score }], source, beats, matched, cuts }`, from the stems on disk (it never separates). Each source's hits are detected in the whole song and cached for the song being edited. A section is first moved as a whole (-100..+60 ms) to fit the hits best, then each beat goes to its hit within 70 ms; beats without one follow the others if at least half matched. `cuts` are the beats where the type changes: where each side clearly sounds like something the other does not (3+ beats and a score of 0.2 on each side), preferably where held beats (longer than 0.15 s) turn into tapped ones or back; without stems only held/tapped counts (3+ on each side). A source's score = beats on its hits x how much of its hits between them were marked x its loudness there; long beats count against drums and bass and are lenient with the soft starts of vocals, short ones count 0.65 for bass, and `other` always 0.8. Suggestions need all the stems; alignment only the section type's own (`manual` uses the best suggestion). `cargo test real_songs -- --ignored --nocapture` with `CUE_CHECK` prints the result for real songs.

### Colored Waveform (`waveform.rs`)

`get_cue_waveform(filePath)` returns `{ per_second: 100, peaks, bands }` of a whole audio file (the song or a stem): the highest sample of every 10 ms (0-255 of the loudest) and its RMS below 400 Hz, between, and above 5 kHz (0-999, one after the other), from three filter chains run in parallel. It needs no stems.

### Light Cue Preview (`cue_preview.rs`)

`set_cue_preview(enabled, host, port, sections)` (sections: `{ start, end, beats, colors?, lengths?, blackout? }`) turns on a live preview of the light-cue editor on HyperHDR. A tokio task started on first use ticks every 25 ms, reads the player's `progress`/`status` from `AppState` (extrapolating between its ~40 ms updates, re-anchoring on seeks/pauses) and sends the same UDP JSON packets as the youtube-music plugin: `sync` every 250 ms and on seek/pause, each section as a `window` (twice) 1 s before it starts, `clear` whenever the sections change (then everything is re-sent) and when the preview is turned off.
