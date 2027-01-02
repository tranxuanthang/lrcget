# LRCGET Frontend Architecture

## Architecture Overview

Vue 3 frontend in Tauri webview. Handles UI, playback, library browsing, lyric editing, and backend communication. Session state only; persistence in Rust/SQLite.

**Tech Stack**: Vue 3 (`<script setup>`), Vite, Tailwind CSS, Vue Final Modal, Floating Vue, Vue Toastification, TanStack Vue Virtual, CodeMirror, `unplugin-icons` + Iconify Material Design Icons (`@iconify-json/mdi`).

**Code Quality**: ESLint with Vue plugin + Prettier for formatting. Run `npm run lint` to check, `npm run format` to format.

**Core Patterns**:
| Pattern | Implementation |
|---------|---------------|
| Shell + modals | Main workspace + modal tasks (no router) |
| Composable state | Module-level refs, no store library |
| Backend-owned persistence | State from Rust commands, minimal client caching |
| Event-driven updates | Backend pushes scan/playback events |
| Virtualized lists | `@tanstack/vue-virtual` for large libraries |

## Project Structure

```
src/
├── App.vue                 # Root shell
├── main.js                 # Entry: plugins, Tailwind import
├── style.css               # Tailwind + custom classes
├── assets/                 # Static images
├── components/
│   ├── common/             # Reusable controls
│   ├── icons/              # Custom icons
│   ├── library/            # Library views + lyric edit/search
│   └── now-playing/        # Playback controls
├── composables/            # Shared state (player, downloader, search, edit)
└── utils/                  # Helpers (lyrics, durations, linting)
```

## State Management

Module-level ref composables (singletons by design):

| Composable           | Purpose                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useGlobalState()`   | `isHotkey`, `themeMode`, `lrclibInstance`, `spectrogramVisible` (+ `toggleSpectrogramVisible` action that persists to config via `set_spectrogram_visible`)                       |
| `usePlayer()`        | `playingTrack`, `status`, `duration`, `progress`, `volume`. Supports both library tracks (with `id`) and file-based tracks (with `file_path`). Listens to `player-state` events |
| `useDownloader()`    | Download queue, progress. Loop started by App.vue at boot                                                                                                                       |
| `useExporter()`      | Mass export queue, progress; each queued track retains submitted formats. Used by ExportViewer modal                                                                                                                         |
| `useSearchLibrary()` | Shared search text and track-centric filters; used by Tracks, Albums, and Artists tabs |
| `useSearchLyrics()`  | Search modal state                                                                                                                                                              |
| `useEditLyricsV2()`  | Edit lyrics modal state                                                                                                                                                         |
| `useEditLightCues()` | Opens the light-cue editor modal (`EditLightCues.vue`) for a library track |
| `useLibraryNavigation()` | Cross-tab navigation: clicking an album/artist name in `TrackItem.vue` or `NowPlaying.vue` switches to the Albums/Artists tab and opens the corresponding entity via `AlbumList`/`ArtistList` exposed methods |

**Boot Flow**: `main.js` → Vue app init → `App.vue` checks `get_init()` → shows `ChooseDirectory.vue` (setup) or `Library.vue` (main). Loads config, applies theme, starts downloader loop.

## UI Architecture

**Main Shells**:

- `ChooseDirectory.vue` - Setup: folder picker, persists via `set_directories`, emits to trigger library view
- `Library.vue` - Header + tabbed panes (Tracks/Albums/Artists/MyLrclib) + `NowPlaying.vue`. Manages scan lifecycle (`scan-progress`, `scan-complete`, `scan_library`)
- `NowPlaying.vue` - Persistent bottom panel. Track metadata, seek/play/volume/speed, lyrics. Keyboard shortcuts (space/enter/arrows) disabled when typing or via `isHotkey` state

**Modals**: `Config.vue`, `About.vue`, `DownloadViewer.vue`

**Common Components**:

- `BaseModal.vue` — Reusable modal wrapper using Vue Final Modal with consistent styling
- `ConfirmModal.vue` — Simple confirmation modal for user actions (e.g., confirming close on unsaved changes)

## Library & Lyrics System

**Library Browsing**:

- Search via `useSearchLibrary()`; shared search text across Tracks/Albums/Artists tabs
- `MiniSearch.vue` with context-aware placeholder; filter dropdown hidden for Albums/Artists
- All tabs use virtualized lists (`@tanstack/vue-virtual`) with IDs only
- Clickable album/artist names in track rows and the NowPlaying panel navigate to the respective tab and open the entity detail view (`AlbumTrackList`/`ArtistTrackList`)

**Lyrics Workflows**:

| Aspect | Details |
|--------|---------|
| **Display** | `LyricsViewer.vue` (synced) / `PlainLyricsViewer.vue`. Click to `seek()` |
| **Search** | `SearchLyrics.vue` + `Preview.vue` for LRCLIB lookup; word-level highlight when available |
| **Normalization** | `normalizeLrclibLyrics()` derives plain/synced/instrumental from `lyricsfile` when LRCLIB omits direct fields |
| **Edit/Publish** | `EditLyricsV2.vue` + `useEditLyricsV2Publish.js` + `useEditLyricsV2Export.js`. For detailed editor behavior, see **Edit/Publish Details** below. |
| **Keyboard Shortcuts** | `KeyboardShortcutsModal.vue` + shared registry in `composables/edit-lyrics-v2/shortcutRegistry.js`. See **Keyboard Shortcuts Details** below. |
| **Mass Export** | `LibraryHeader.vue` → `ExportViewer.vue` → `useExporter()` queue → `export_track_lyrics` per track |
| **My LRCLIB** | User workflows (preview, edit, publish, flag) in `my-lrclib/` |
| **Track Association** | My LRCLIB edit flow: `prepare_lrclib_lyricsfile()` → `AssociateTrackModal.vue` → `EditLyricsV2.vue` with `trackId: null` (temporary association only) |

### Download and Export preferences

`Library.vue` mounts one `DownloadOptionsPopup.vue` for the library-wide button and the album/artist row and detail Download actions. `useDownloadOptions()` owns the shared draft, hydration, submission, and queue preparation. `useDownloadTrigger()` captures an immutable target ID/name and the clicked anchor; row triggers hold no separate popup or preference state. Scrolling outside the popup, recycling/unmounting its trigger, Escape, or dismissal clears the draft. Late hydration or hide events from an older target cannot change the new session. Only confirmation saves preferences and queues tracks for the captured target with the confirmed filters. The manual Export popup stays separate. `useExportPreferences()` (`composables/export-preferences.js`) provides one reactive source backed by `get_config` / scoped `set_export_preferences` commands. Both popups load drafts on opening and save only on submission; dismissing discards drafts. No browser storage is used. Popup styling is scoped to `DownloadOptionsPopup.vue` and manual Export in `LibraryHeader.vue`: theme-aware error text, readable disabled actions, darker accent action backgrounds for text contrast, and viewport-bounded scrolling.

The Download popup also drafts the three existing Configuration “Download lyrics for” choices above a separator and the auto-export controls. `utils/download-filter.js` matches Configuration’s skip-flag mapping (plain-flag precedence), and submission saves those existing flags with export preferences in one scoped update. Queue filters use the captured submission, not returned/re-read config. Configuration remains available and refreshes from `get_config` before opening. The popup contains controls and actionable errors without explanatory export copy.

Shared fields are `export_txt`, `export_lrc`, and `export_embedded`. `auto_export_enabled` belongs only to Download. Download updates applicable format choices when enabled; turning it off preserves all formats. Manual Export does not update the toggle. Both popups show the embedded choice under the experimental `try_embed_lyrics` gate and preserve its remembered value when disabled. Defaults: auto-export off, LRC selected, TXT/embedded off. Automatic export accepts embed-only batches when the gate is enabled; at least one effective format is required.

`downloader.js` queues `{ trackId, autoExport }` entries; `autoExport` is an immutable TXT/LRC/embedded snapshot or null. The album/artist row actions (`AlbumItem.vue`, `ArtistItem.vue`) and detail actions (`AlbumTrackList.vue`, `ArtistTrackList.vue`) use the same popup and snapshots as Download All. Scope queries use `get_album_track_ids` / `get_artist_track_ids` with the submitted skip flags; library-wide queries retain their existing presence filters. Single-track Download, Apply, and editor saves are unchanged. `export.js` queues `{ trackId, formats }` with immutable ordered TXT/LRC/embedded selections. Subsequent submissions cannot mutate queued batches.

`download_lyrics` still returns a string. Post-save export failures are appended to that string and stay on the existing green success/FOUND log path in `DownloadViewer.vue`. No reporting UI or retry flow is added. The shared writers still overwrite targets and delete the opposite sidecar; format-operation success does not imply both files remain.

### Edit/Publish Details

`EditLyricsV2.vue` combines CodeMirror plain editing and synced editing with a word timing lane.

- Props/context: `audioSource` (playback source), `lyricsfile` (editing target), `trackId` (save behavior)
- Instrumental mode: toggle via `PlainLyricsEmptyState.vue` / `SyncedLyricsEmptyState.vue`
- **Word sync** (beside the speed): the song's `metadata.word_sync`, which says if MVAA's videos light up its words or whole lines. It only changes by hand, and is saved with Save.
- **Sing tab** (`edit-lyrics-v2/sing/SingPanel.vue`): times lines by singing them, tapping R at every syllable, or both at once, for one part (the emoji the lines start with), the lines without one, or all. Under the song's waveform (`CueWave.vue`) are the lyrics in pink and the sung lyrics in blue, word by word (`wordLanes.js`, tested), and the microphone's level or the taps; `SingPrompt.vue` shows both lighting up while they play (only the pink ones if it wasn't sung; a line in white has no word times, and the list marks the ones that do with a dot). The times found are never put in the lyrics: they are kept apart as the song's sung lyrics, listed beside its own to compare them. “Use” copies one line's times and its words' (with Undo), to be saved with Save; without “Words too”, “Use words” stays in the line until they match, and sets `metadata.retime: false`, so MVAA's `retime` leaves the song alone. A take starts 3 seconds before its line, to catch the tempo: a count-in for the part of it that the song doesn't have, and the rest is recorded too, in case the line's time is late. The editor can't be closed while recording.
  - `sungLines.js` (tested): parts, the lines of a take, and putting the new times in (sorts the lines, refits the empty ones, moves or replaces the words).
  - A take of the voice waits 3 seconds before its lines are timed, with “Save record” (time them now) and “Repeat” (delete it and record again) beside Record. Listening to it or choosing a line stops the wait.
  - `missedLines.js` (tested): what is sung in a take where the lyrics have nothing. The panel asks “Are you singing missed lines?” with the words guessed (`hear_sung_phrases`: Whisper, only if its model is already in `~/.cache/whisper`) to correct them, and adds the lines to the lyrics, with their words timed, to be saved with Save.
  - The line chosen there is the selected one in the Synced tab, which opens with it in the middle.
  - `stemLines.js` (tested): “Vocals” on a line times it by the song's vocal stem, as if it had been sung (`time_lines_by_stem`): it goes to the sung lyrics too. It looks only between the lines beside it.
  - `secondLyrics.js` (tested): which sung line goes with which of the lyrics (even if its text or time was corrected), and a new take replacing only its lines.
  - `SingPrompt.vue`: what to sing now and next, in syllables while tapping. Lines that sound together go to two sides (`duoLines.js`, tested; the same rule as tuna-lyrics' `layout/blocks.ts`), and the syllable of the last tap is yellow (`followTaps.js`, tested; only for the screen).
  - `bothTimes.js` (tested): joins the two when a take was sung and tapped. Where they agree, the line is sure and gets the voice's time; where they don't, the clearer one is used, or the line is left unchecked if both look right.
  - `tappedLines.js` (tested): syllables of Spanish, English, Korean and kana, and which taps are of which line, allowing for missed and extra taps. A key held until the next tap is a long note, not a pause between lines. The time of each syllable is saved in its word as `syllables: [{ text, start_ms, end_ms }]` (`utils/wordSyllables.js`, tested, keeps them right when the word is edited), only in words with more than one and when the taps match the syllables. They are left out when publishing.
- **Syllables in the Synced tab:** the word lane edits pieces instead of words (`toPieces` / `fromPieces` in `utils/wordSyllables.js`, tested): a word's syllables are separators of their own, in blue, that move, sync and delete like the others. The Syllables button cuts every whole word evenly (`cutPieces`); a double-click cuts inside a word, or between two words where there's a space or the language has none. The dot of a line is blue with syllables, green with words, gray without.
- **Syllables written with "-"** (`utils/hyphenSyllables.js`, tested): words like `sa-` `te-` `llites` become one word with syllables when the editor opens them, which leaves the lyrics unsaved until Save. The "-" stays where it's how it's written (`oh-oh`, `ka-ching`, `to-to-todo`) and when it's typed in a line.
- Publish/export: handled by `useEditLyricsV2Publish.js` and `useEditLyricsV2Export.js`. A **Write yaml at save** checkbox in the Save dropdown (persisted in `localStorage`) writes the current lyricsfile YAML as `{stem}.yaml` next to the song on Save / Ctrl+S. It does not replace `.txt` / `.lrc` export and is skipped when there is no audio file.
- Plain lyrics follow synced lines. Opening a file keeps the stored plain text, and typing in the plain editor still changes only plain lyrics. Any later synced-line edit rebuilds plain lyrics from the synced lines, one plain line per synced line. A word-synced line contributes its joined word text.
- Synced lines: multi-line selection via drag and Ctrl/Cmd+click, with floating bulk rewind/forward/delete toolbar
- Synced line nudge shortcuts: `Left`/`Right` adjust selected line start by `-/+100ms`; `Shift+Left`/`Shift+Right` adjust selected line end by `-/+100ms`; `P` replays the selected line; `Q` replays from 500ms before line start (the same lead-in as the spectrogram/word-lane context window)
- End timestamp visibility: in synced rows, the end timestamp pill stays visible even without hover when it differs from the next line's start timestamp (helps surface gaps/overlaps), and color-codes direction (`before` = gap, `after` = overlap)
- Player bar: playback speed control (`0.5x`-`2.0x`)
- Line status: each synced line row shows a tiny word-sync status dot
- Word timing: multi-separator selection (Ctrl/Cmd+click + Shift+click), merge separators (`Delete`/`Backspace`), hover split preview snapped to grapheme boundaries, double-click split at cursor, `Z` syncs selected separator then advances (line-end separator sync advances to next line), `I` replays from the selected separator, clicking a separator plays from that word, `1`-`5` replay 1-5 separators back (clamped to the first separator), and `J`/`L` rewind/forward that word by 10ms then play from it. Dragging a separator plays from its new time. Dragging or clicking the last separator instead plays from three separators back, and never more than 3 seconds before that separator. The click released at the end of a separator drag does not seek again. Each line also has a separator at the end of the last word (the line end); `J`/`L` on that separator move `line.end_ms` the same way the first separator moves `line.start_ms`.
- Narrow segment hint: when a segment is too narrow to show text, a visible hint is rendered beneath it with the next word text
- Boundary sync: can cascade adjacent boundaries so sync is not blocked by intervening separators, while staying within line bounds
- Word boundary chain enforcement: dragging the start of word N (or `Z`-syncing it) also writes `end_ms` on word N-1 in the same update, so the shared boundary stays consistent in the persisted data — not just visually. The dragged word's own `end_ms` is deliberately left alone, so an overshoot that produces `start_ms > end_ms` on a word is observable rather than silently clamped
- Word start-after-end warning: `SyncedWordTimingSegment.vue` renders a small amber `mdi/alert` above any segment whose `word.start_ms > word.end_ms`, with a `word start is after end` title tooltip. Triggers reactively during drag because `displayedWords` propagates the live `start_ms` while `word.end_ms` stays at its stored value
- Reset behavior: clears persisted word timings and reloads default (non-persisted) segmentation
- Line-start mutations (nudge `±100ms`, sync to progress, bulk shift): `setLineStartMs` locks `word[0].start_ms` to the new line start, then forward-cascades successors so each word starts at least `MIN_WORD_DURATION_MS` (10 ms) after its predecessor.
- Line-end mutations (nudge `±100ms`, sync to progress, sync-to-next, or `J`/`L` on the last-word-end separator): `setLineEndMs` mirrors the start logic for the last word only — if `word[lastIdx].end_ms` is explicit (finite), it's locked to the new line end. Implicit ends (the common case, derived by the lane from the next word's `start_ms` or `laneEndMs`) are left untouched. Moving the extra last-word-end separator with `J`/`L` (or syncing it) writes both `word[last].end_ms` and `line.end_ms` once word timings are persisted. Dragging the first separator or the last separator on a line that only has preview timings updates `line.start_ms` or `line.end_ms` and leaves `words` unset, so the line stays line-synced.
- Selection behavior: selecting a synced line starts at the second boundary by default. Pressing a line highlights the drag range immediately, and the active line (word lane and spectrogram) changes when the pointer is released
- Synced line operations: each row has a `sync-end-to-next` button (`arrow-collapse-right` icon) that snaps the current line's `end_ms` to the next line's `start_ms`. Empty/whitespace lines also get an `expand-to-fill-space` button (`arrow-expand-horizontal`, next to delete) that snaps `start_ms` to the previous line's `end_ms` and `end_ms` to the next line's `start_ms`, so karaoke-clearing blank lines fill the gap without changing lyric text. The same action is available in the multi-select toolbar for selected empty lines. `addSyncedLineAt` pre-fills `start_ms` from the previous line's `end_ms` and `end_ms` from the next line's `start_ms`, so inserts drop in pre-timed. The between-line button copies `start_ms` and `end_ms` from the line above the gap instead. While a line's text input is focused, `Alt+Enter` splits that line at the cursor. The caret stays at the start of the new line. A line that already has word timings uses the word time at the caret as the new line boundary and leaves those word times in place. A line without word timings divides `start_ms`–`end_ms` by word count, so six words split between the third and fourth meet at half, and a split between the first and second word takes one sixth of the window. Text typed before the split is applied first through the same word-timing remap as a normal text edit (below). When the line input is not focused and a separator is selected in the word lane, `Alt+Enter` (`splitLineAtSelectedSeparator` in the word-timing registry) splits the line at that separator via `splitSyncedLineAtWord`: words before it stay on the first line, the rest move to the new one, word times are kept in their stored format (implicit ends stay implicit), and both lines take their `start_ms`/`end_ms` from their first and last word. The first and line-end separators do nothing. A line with only preview timings uses them for the line times but stays without stored words. The new line is selected
- Text edits keep word timings: `updateLineText` (and a caret split with edited text) runs `remapWordTimings.js`, which diffs the old word text against the new text character by character and carries each word's time over. A typo fix keeps the word's time. A space or dash added inside a word splits it, and the time is divided between the pieces by letter count. Deleting the space or dash after a word joins it with the next one across both times. A removed first word moves `line.start_ms` to the next word's start, and a removed last word moves `line.end_ms` to the previous word's end. A removed middle word gives its time to the next word (its `start_ms` moves back). The stored word format does not change: `end_ms` is kept only on words that already had one, and other ends stay implicit. Only when the remap fails (no stored words, a word without `start_ms`, empty text, or a very long line) are the word timings cleared as before
- Overlap highlight: `SyncedLyricsEditor.vue` computes `overlappingLineIndexes` — every line that's part of an overlapping pair anywhere in the song gets an amber tint, computed in a single-pass sweep that relies on the sorted-by-`start_ms` invariant
- Stable line identity & reorder: each in-memory synced line carries an integer `id` (generated by `nextLineId()` in `utils/lyricsfile.js`, attached by `normalizeSyncedLine`, stripped before YAML output). The v-for keys by `line.id`, so a `start_ms` mutation that crosses a neighbor re-sorts the array while preserving inline-edit state on the moved row. Selection follows the moved line by id; saves re-attach existing ids by array index so v-for keys don't churn across round-trips
- Spectrogram: when audio is available and the toggle is on, `SpectrogramPanel.vue` renders an inferno-mapped log-frequency spectrogram (50 Hz–8 kHz) of the selected line's audio slice above the timeline, including blank lines that have start and end timestamps. It shares a window of `[lineStart-500ms, lineEnd+500ms]` (clamped at 0) with the word lane so miss-synced lyrics can be compared against neighboring audio. The extra 500ms also leaves a visible gap when dragging the first/last separator, instead of snapping the line flush to the lane edge on release. Backed by Rust `get_audio_slice` + frontend FFT. Results memoized by `(file_path, start_ms, end_ms)` in a bounded module-level cache. The lane grows from `h-[5rem]` to `h-[13rem]` when the spectrogram is shown. Visibility is toggled by a circular waveform/eye-off button in the lane header and persisted globally via `useGlobalState().spectrogramVisible` and `config_data.spectrogram_visible`. In **Vocals** and **Music** mode the panel reads those stems instead of the original mix
- Stems: a voice button beside YAML debug runs `demucs --shifts=4 --flac` on the current song (requires Demucs on PATH). The lyrics and the light cues share the same four stems (`vocal_stem.rs`): FLAC files in `{song_dir}/separated/{model}/{song}`, where Demucs leaves them when it's run in the song's folder, so they are copied with the library. `song.txt` there has the sound they come from (`sound_key`: the audio without its tags, or the MD5 a FLAC has of its samples): stems of another version of the song aren't used, and folders without it (made by hand) are trusted. The library scan skips them (`is_stem`). Stems from before, in `stems/{sound}` under the app cache dir, are still used. The star button ("Best stems" in the light cues) makes them with `htdemucs_ft`, after a warning that it's slow (`utils/bestStems.js`): they go to `separated/htdemucs_ft/{song}`, beside the usual ones, and are used instead of them everywhere. A Song / Vocals / Music toggle swaps both player audio and the spectrogram while keeping timestamps/progress aligned. The music isn't a file: `music.stems` in that folder means drums, bass and other together, which `music.rs` adds up while playing and `decode_slice` while reading
- Click-to-seek: clicking on the spectrogram or the word-timing timeline emits `seek` and jumps playback to that horizontal position. Clicks are NOT consumed by boundary handles or by word segments whose split preview is currently being rendered. While a separator is dragged, a vertical guide at the drag time spans the spectrogram and the word timeline the same way the playback playhead does, with the timestamp at the top. 
- Playback recovery: clicking play on a line after the track has finished now reloads the track with full metadata before seeking, instead of racing a bare-`{trackId}` `play_track` invocation against `seek_track`

### Keyboard Shortcuts Details

Shortcut behavior and shortcut-menu content share one canonical registry:

- Definitions live in `composables/edit-lyrics-v2/shortcutRegistry.js`
- Runtime handlers consume that registry: `useEditLyricsV2Hotkeys.js`, `useEditLyricsV2SyncedHotkeys.js`, `useEditLyricsV2WordTimingHotkeys.js`
- Menu data (`keyboardShortcuts.js`) is derived from the same registry
- Result: shortcut behavior and displayed shortcut menu stay in sync
- Shortcut-aware button tooltips are also derived from the same registry (e.g., `Sync line to current playback (Space)`)
- Shortcuts are configurable via registry override APIs (`setShortcutOverride`, `resetShortcutOverride`, `resetAllShortcutOverrides`) and persisted in browser `localStorage`
- `KeyboardShortcutsModal.vue` includes a Configure mode window to remap shortcuts by key capture and reset per-shortcut or all shortcuts
- Configure mode detects duplicate shortcut assignments and shows warnings both globally and per conflicting shortcut
- Configure mode shows capture/result feedback through button color states (listening, assigned, canceled, reset)
- Modified shortcuts (customized from defaults) are highlighted via key chip and reset-button colors
- Access: header keyboard icon and `Ctrl+/` open `KeyboardShortcutsModal.vue`

Utils: `src/utils/` (parsing, linting), Composables: `composables/edit-lyrics-v2/`, `composables/export.js`. Default word timing tokenization uses backend `segment_words` (Charabia), with frontend tokenizer fallback. Hangul tokens are space-delimited words, with punctuation kept on the word, in both the backend segmenter and the frontend fallback. Japanese, Korean, Chinese, Thai, Bengali and Hindi words are repeated in Latin on a second line of the word segment (`utils/romanize.js`, through the async `useRomanization` composable). Chinese characters follow the kana or Hangul in their line, otherwise the rest of the song (`detectHanLanguage` in `utils/lyrics-language.js`, computed in `SyncedLyricsEditor.vue` and passed down as `hanLanguage`), and are read as Japanese, Korean or pinyin. Words are read in the context of their line. Default Japanese words come from `segmentWords` (`utils/segment-words.js`), used by both the word lane and the spacing of the romanized line list: it takes the backend words and removes cuts before verb endings and inside dictionary words (`utils/japanese-words.js`). Stored words are not re-split, and the line list always uses the default words. Japanese uses `kuromoji` (`utils/japanese-tokenizer.js`), whose dictionary (~17 MB) is bundled and served under `/kuromoji/` by the `kuromojiDictionary` plugin in `vite.config.js`; the dictionary and the non-Korean language libraries load on first use. In the synced line list, lines other than the active one show that romanization, in parts linked to the stored words (`romanizeLine`) so the playing word turns yellow there too; when the pieces of a split word sound different apart (言っ + て), the whole romanized word lights up. The active line and its text editor keep the original text.

## Technical Details

**Styling**: Tailwind CSS + custom classes in `style.css`. Primary accent palette (`hoa`) from `tailwind.config.cjs`. Structural colors (backgrounds, text, borders) use Tailwind's default `neutral` scale. Dark mode via `html.dark`. Semantic classes: `.button`, `.input`, `.select`, `.modal-content`, `.link`.

**Icons**: Icons are imported directly per-file from `~icons/mdi/*` (powered by `unplugin-icons` in `vite.config.js`). Avoid adding `mdue`; use MDI icon imports instead.

**Utilities**: `src/utils/` — duration formatting, line counts, lyric parsing/linting, Lyricsfile YAML helpers (including LRCLIB payload normalization for lyricsfile-first responses).

### Playback System

The player supports two types of tracks via a unified `PlayableTrack` type:

| Track Source       | Required Fields | Backend Command                               |
| ------------------ | --------------- | --------------------------------------------- |
| Library (Database) | `id`            | `play_track({ trackId: id, ...metadata })`    |
| File Picker        | `file_path`     | `play_track({ filePath: path, ...metadata })` |

**`usePlayer().playTrack(track)`** automatically detects the track source:

- If `track.id` is present → Database track, fetches full data from SQLite
- If only `track.file_path` is present → File-based track, metadata extracted from file or provided directly

This enables the V2 lyrics editor to support playback for:

- Scanned library tracks (full features)
- Arbitrary files from file picker (full features)
- Tracks without audio (disabled playback, manual timestamp editing only)

## Testing

**Framework**: Vitest. Run `npm test` (once) or `npm run test:watch` (watch mode).

Tests live next to the source files they exercise (e.g. `word-tokenizer.test.js` for `word-tokenizer.js`). Add tests for any utilities that involve non-trivial branching logic (e.g. parsing, tokenization, transformations). `export-workflows.test.js` verifies shared preferences and batch snapshots with mocked commands. `download-options.test.js` uses a minimal Vue renderer to exercise all four album/artist trigger setups, recycling/unmount lifecycle, target isolation, and scope queries without a DOM or real downloads. DOM component tests are not yet set up.

## Light Cue Editor

`EditLightCues.vue` (opened from the lightbulb button in `TrackItem.vue`) edits a song's light-cue file for HyperHDR (backend: `light_cues.rs`). The bulb is filled when the song has light cues (`has_light_cues`), an outline otherwise; rows check again when `lightCuesVersion` (`composables/light-cue-status.js`) changes, after a save. It mirrors the synced lyrics editor: sections instead of lines, beats instead of words.

- **Components** (`components/library/light-cues/`): `CueSectionRow.vue` (like `SyncedLyricsLineRow`: play, set start/end to playback, ±100 ms nudges, `CueTypeButtons.vue` with one emoji per type, strip with the beats and their lengths, on the same time scale in all the rows (as wide as the longest section), an Align button that is gray until the row is aligned, and again when its beats or type change (`alignmentKey`; saved as `aligned: true`), a Fit button that is gray while the row has empty parts to cut, delete), `CueBeatLane.vue` (like `SyncedWordTimingLane`: `SpectrogramPanel` of the chosen audio with a frequency range per type, beats as colored blocks with gaps — each block is how long the beat is lit: its `len`, or for a tapped beat a 150 ms flash (`beatLength`: at most 65% of the time to the next beat, so fast beats still strobe), which is also what is saved and sent; click seeks, double-click adds, like word sync, a block's left/right thirds resize the beat (its `len`: seconds at full brightness, saved as the optional `lengths` list) and the middle third moves it, keeping the grab offset and its length, never closer than 30 ms to a neighbouring block; the section start/end edges are draggable too — the view stays frozen while dragging, the edge is clamped to the neighbouring sections, beats left outside are dropped on release and playback jumps to the moved edge), `cueTypes.js` (types kick/drums/bass/vocals/other/mix/manual — shown as "Undefined" — and blackout — lamps completely off for the whole section, which has no beats (those it had come back if the type is changed again before saving) — : label, emoji, stem the wand uses, color, spectrogram range).
- **Recording:** hold R (or the "Hold R" button of `CueRecorder.vue`) while the song plays: each press is a beat with the length of the hold (under 150 ms = tap, no length); going back and recording over earlier beats replaces them, while beats of the same take never replace each other however fast they are (`recordBeat`), Shift+R removes the last one. Recorded beats wait outside the sections in a whole-song strip that previews the sections they would make; "Make sections" (M) cuts them with `groupBeats` (`recordedBeats.js`, tested) at pauses longer than `gap`, each section starting `before` its first beat and ending `after` its last one (sharing the pause if it is too short), never over existing sections; beats inside an existing section are added to it. "Undo" is offered until something else changes. Beats not in a section yet are saved in the file as `recorded: [{ t, len }]`, which only the editor reads.
- **Fit** (`fitSection`, tested): T / "Fit" shortens the section to 0.1 s around its beats, Shift+T / "Fit all" every section; it never makes one longer. With the recorder's Fit checkbox (on by default) the sections made by "Make sections" and the parts of a "Split?" are fitted too, after aligning (`fitNew`), and the `before`/`after` settings are hidden and not used.
- **Alignment and suggested types** (`match_cue_beats`, `matchedBeats.js`, tested; need the stems): F / "Align" moves the section's beats to the real start of the sound of its type, Shift+F / "Align all" every section; the section grows if a beat leaves it, never over its neighbours. A chip in `CueSectionRow.vue` ("Vocals?") suggests a type for undefined sections, or when another one fits better; "Split?" offers to split a section that mixes types (`cuts`), and "Accept N suggestions" does both everywhere. Recorded beats are also cut by type when the recorder is on Auto; suggestions are refreshed 400 ms after a change. "Make sections" uses both: type Auto (without stems: undefined; when "Generate stems" finishes, `guessTypes` gives the undefined sections their type) and the Align checkbox. One undo step is kept for "make sections" and "align".
- **Audio buttons** (`CueStemButtons.vue`, next to the player bar): one for the song and one for each of the stems `get_cue_stems` finds (the four, and the instrumental: the three without the voice). It switches playback (position kept) and the spectrogram. Opening a section, or a change of its type (chosen or guessed), shows that type's stem in the spectrogram (`spectrogramStem`, named in its corner) without changing what plays; an undefined section shows what is heard. "Generate stems" (`separate_cue_stems`) shows while drums/bass/other are missing.
- **Waveform** (`cueWave.js`, tested; `CueWave.vue`): that of what is heard (`get_cue_waveform`, no stems needed), colored like in MVAA and VirtualDJ: red bass, green voices and melody, blue cymbals. `CueRecorder.vue` draws it behind the whole-song strip (dimmed where there is no section yet, each section with a line of its type's color) and, zoomed (wheel: 2-60 s), in a view that scrolls under a fixed playhead with the sections and the beats, so there is something to follow while recording.
- **MVAA's marks** (`get_cue_marks`, `cueMarks.js`, tested; `CueMarks.vue`): the part of the song MVAA's party mix uses, from the `mix.json` MVAA keeps beside its songs (none for other songs). The strip, the waveform and the beat lane hatch what is never lit and tint the transitions, with a green line where the song is whole and an orange one where it ends; under the waveform are both times and a warning while the playhead is outside, and the sections that are all outside are dimmed ("Not used"). Read again when the window gets the focus.
- **Wand:** `generate_cue_beats` for the section's type; disabled for undefined sections or when the needed stem is missing.
- **Seeking:** clicks on the player bar, spectrogram, beat lane or a beat only move the position (`seekTo` keeps play/pause); play buttons and P/Q/I play (`playAt`), and a row's play button also selects its section. The lane shows the playhead and a mouse cursor with its time across the spectrogram and the beats.
- **Clock:** `player-state` progress (~40 ms) extrapolated with `performance.now()`; beats/boundaries set from the keyboard while playing are moved earlier by the tap offset (scaled by the playback speed).
- **Shortcuts** (keyboard button lists them): R (hold) record a beat, Shift+R remove the last recorded, M make sections, F (Shift+F) align the section (all), Space start section / Shift+Space end / Enter end and start next, ↑↓ sections, ←→ (Shift) nudge start (end), P/Q play, Backspace delete section, G wand, S beat at playback, A/D select beat, J/L move beat 10 ms, I play from beat, Delete remove beat, X clear, K split the section at the playhead (both parts keep their beats, the second gets selected), Ctrl+Space play/pause, Ctrl+S save. Global hotkeys are disabled while open.
- **HyperHDR preview:** the header's HyperHDR toggle (+ `host:port`, default `127.0.0.1:19446`) calls `set_cue_preview` with the finished sections, debounced 150 ms after every change and turned off when the editor closes, so the lamps follow the edits while the song plays.
- **Persistence:** cue files in `{song_dir}/light cues/{artist} - {title}.json`, so they are copied with the library (the folder chosen in older versions is still read, never written, for songs without one there); tap offset, sensitivity, last type/color, recording and preview settings in `localStorage`; saved with `save_light_cues` (sections without an end are skipped).
- `SpectrogramPanel.vue` gained optional `minHz`/`maxHz` props (defaults 50/8000 keep the lyrics editor unchanged).
