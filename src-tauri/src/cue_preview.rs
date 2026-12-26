//! Live preview of the light-cue editor on HyperHDR: while enabled, the
//! sections being edited are sent over UDP in sync with lrcget's own player,
//! with the same packets the youtube-music `light-cues` plugin sends
//! (see HyperHDR's CueReceiver): `window` ~1 s ahead, `sync` every 250 ms and
//! on seek/pause, `clear` on changes and when the preview stops.

use std::collections::HashMap;
use std::net::UdpSocket;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::player::PlayerStatus;
use crate::state::AppState;

const TICK: Duration = Duration::from_millis(25);
const SYNC_EVERY: Duration = Duration::from_millis(250);
const LOOK_AHEAD: f64 = 1.0;
const SEEK_THRESHOLD: f64 = 0.3;
const WINDOW_REPEATS: u8 = 2;

#[derive(Clone, Deserialize)]
pub struct PreviewSection {
    pub start: f64,
    pub end: f64,
    pub beats: Vec<f64>,
    #[serde(default)]
    pub colors: Option<Vec<Option<String>>>,
    #[serde(default)]
    pub lengths: Option<Vec<Option<f64>>>,
    /// no light at all
    #[serde(default)]
    pub blackout: bool,
}

#[derive(Default)]
struct Preview {
    enabled: bool,
    target: String,
    sections: Vec<PreviewSection>,
    sent: HashMap<usize, u8>,
    // clock: last progress reported by the player and when it changed
    anchor: Option<(f64, Instant)>,
    playing: bool,
    last_sync: Option<Instant>,
    socket: Option<UdpSocket>,
    // for the editor's status line
    packets: u64,
    windows: u64,
    last_error: Option<String>,
    last_time: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewStatus {
    pub enabled: bool,
    pub target: String,
    pub packets: u64,
    pub windows: u64,
    pub playing: bool,
    pub time: f64,
    pub last_error: Option<String>,
}

fn preview() -> &'static Mutex<Preview> {
    static PREVIEW: OnceLock<Mutex<Preview>> = OnceLock::new();
    PREVIEW.get_or_init(|| Mutex::new(Preview::default()))
}

impl Preview {
    fn send(&mut self, message: serde_json::Value) {
        if self.socket.is_none() {
            match UdpSocket::bind("0.0.0.0:0") {
                Ok(socket) => self.socket = Some(socket),
                Err(err) => {
                    self.last_error = Some(format!("Cannot open a UDP socket: {err}"));
                    return;
                }
            }
        }
        if let Some(socket) = &self.socket {
            let mut message = message;
            message["v"] = json!(1);
            match socket.send_to(message.to_string().as_bytes(), &self.target) {
                Ok(_) => {
                    self.packets += 1;
                    self.last_error = None;
                }
                Err(err) => {
                    let text = format!("Send to {} failed: {err}", self.target);
                    eprintln!("cue preview: {text}");
                    self.last_error = Some(text);
                }
            }
        }
    }

    fn song_time(&self, now: Instant) -> Option<f64> {
        self.anchor.map(|(progress, at)| {
            if self.playing {
                progress + now.duration_since(at).as_secs_f64()
            } else {
                progress
            }
        })
    }

    fn tick(&mut self, progress: f64, playing: bool) {
        let now = Instant::now();

        // the player's progress moves in ~40 ms steps: keep our own clock
        // running between them, re-anchoring on a real jump (seek) or pause
        let expected = self.song_time(now);
        let mut force_sync = false;
        match expected {
            Some(expected) if playing == self.playing => {
                if (progress - expected).abs() > SEEK_THRESHOLD {
                    self.anchor = Some((progress, now));
                    self.sent.clear();
                    force_sync = true;
                } else if !playing {
                    self.anchor = Some((progress, now));
                }
            }
            _ => {
                self.anchor = Some((progress, now));
                self.playing = playing;
                self.sent.clear();
                force_sync = true;
            }
        }

        let time = self.song_time(now).unwrap_or(progress);
        self.last_time = time;
        let due = self.last_sync.map_or(true, |at| now.duration_since(at) >= SYNC_EVERY);
        if force_sync || due {
            self.send(json!({ "t": "sync", "now": time, "playing": self.playing }));
            self.last_sync = Some(now);
        }

        if !self.playing {
            return;
        }
        for id in 0..self.sections.len() {
            let section = &self.sections[id];
            if section.end <= time || section.start - time > LOOK_AHEAD {
                continue;
            }
            let count = self.sent.get(&id).copied().unwrap_or(0);
            if count >= WINDOW_REPEATS {
                continue;
            }
            let mut message = json!({
                "t": "window",
                "id": id,
                "start": section.start,
                "end": section.end,
                "beats": section.beats,
                "now": time,
            });
            if let Some(colors) = &section.colors {
                message["colors"] = json!(colors);
            }
            if let Some(lengths) = &section.lengths {
                message["lengths"] = json!(lengths);
            }
            if section.blackout {
                message["blackout"] = json!(true);
            }
            self.send(message);
            self.windows += 1;
            self.sent.insert(id, count + 1);
        }
    }
}

fn start_loop(app: AppHandle) {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(TICK);
        loop {
            interval.tick().await;
            let player_state = {
                let state = app.state::<AppState>();
                let guard = state.player.lock();
                guard
                    .ok()
                    .and_then(|player| {
                        player
                            .as_ref()
                            .map(|p| (p.progress, matches!(p.status, PlayerStatus::Playing)))
                    })
            };
            let Ok(mut preview) = preview().lock() else { continue };
            if !preview.enabled {
                continue;
            }
            if let Some((progress, playing)) = player_state {
                preview.tick(progress, playing);
            }
        }
    });
}

/// Turns the preview on (with the sections to show) or off.
pub fn set(
    app: &AppHandle,
    enabled: bool,
    host: &str,
    port: u16,
    sections: Vec<PreviewSection>,
) -> Result<(), String> {
    let mut preview = preview().lock().map_err(|_| "Preview state is locked".to_string())?;
    let target = format!("{host}:{port}");

    if !enabled {
        if preview.enabled {
            preview.send(json!({ "t": "clear" }));
        }
        preview.enabled = false;
        preview.sections.clear();
        return Ok(());
    }

    // something changed: drop what HyperHDR has and send it again
    if preview.enabled {
        preview.send(json!({ "t": "clear" }));
    }
    preview.enabled = true;
    preview.target = target;
    preview.sections = sections;
    preview.sent.clear();
    preview.anchor = None;
    preview.last_sync = None;
    drop(preview);

    start_loop(app.clone());
    Ok(())
}

pub fn status() -> PreviewStatus {
    let preview = preview().lock();
    match preview {
        Ok(p) => PreviewStatus {
            enabled: p.enabled,
            target: p.target.clone(),
            packets: p.packets,
            windows: p.windows,
            playing: p.playing,
            time: p.last_time,
            last_error: p.last_error.clone(),
        },
        Err(_) => PreviewStatus {
            enabled: false,
            target: String::new(),
            packets: 0,
            windows: 0,
            playing: false,
            time: 0.0,
            last_error: Some("Preview state is locked".to_string()),
        },
    }
}
