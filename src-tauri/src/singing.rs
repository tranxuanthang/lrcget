//! Takes: the user singing some lines of a song into the microphone while it
//! plays. A clean voice with known words is much easier to time than the song,
//! so the lines get their times from it.
//!
//! A take is a WAV and a JSON in `{app data}/sung takes/{song}`. It never leaves
//! the computer.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use xxhash_rust::xxh3::xxh3_64;

use crate::{decoder, player::PlayerStatus, state::AppState, vocal_stem};

const SCRIPT: &str = include_str!("python/sing_align.py");
const POINT: f64 = 0.01; // seconds; the peaks for the screen, and the envelopes
const LONGEST: f64 = 20.0 * 60.0;
/// How late somebody sings with a song, through the whole sound path, when it can't be measured.
const USUAL_DELAY: f64 = 0.15;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Take {
    pub id: String,
    /// The mark of the lines that were sung ("🐼"), "" for the ones without, null for all.
    pub part: Option<String>,
    /// Song seconds when the recording starts (may be under 0), and song seconds per second of it.
    pub from: f64,
    pub speed: f64,
    pub seconds: f64,
    /// Song seconds of the first line that was going to be sung.
    pub first: f64,
    /// And its text: its time may change later.
    #[serde(default)]
    pub text: String,
    /// 0..1, the loudest sample.
    pub peak: f64,
    /// The syllables tapped while singing: song seconds when the key went down and up.
    #[serde(default)]
    pub taps: Vec<(f64, f64)>,
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct SungLine {
    pub start: f64,
    pub end: f64,
    /// 0..1, how much it sounded like the words.
    pub clear: f64,
    pub words: Vec<[f64; 2]>,
}

#[derive(Debug, Serialize)]
pub struct Timed {
    pub lines: Vec<Option<SungLine>>,
    /// When something is sung in the take, whatever it says.
    pub voice: Vec<[f64; 2]>,
    /// Seconds the singer was behind the song, already taken off.
    pub delay: f64,
    /// False when there was nothing to compare with and `delay` is just the usual one.
    pub measured: bool,
}

struct Recording {
    stop: mpsc::Sender<()>,
    thread: std::thread::JoinHandle<Result<Option<Take>, String>>,
}

fn current() -> &'static Mutex<Option<Recording>> {
    static CURRENT: OnceLock<Mutex<Option<Recording>>> = OnceLock::new();
    CURRENT.get_or_init(|| Mutex::new(None))
}

/// What came from the microphone so far, and when the last of it did.
struct Heard {
    samples: Vec<f32>,
    last: Instant,
    error: Option<String>,
}

pub fn microphones() -> Vec<String> {
    let host = cpal::default_host();
    let first = host.default_input_device().and_then(|d| name(&d));
    let mut names: Vec<String> = first.into_iter().collect();
    for device in host.input_devices().into_iter().flatten() {
        if let Some(name) = name(&device).filter(|n| !names.contains(n)) {
            names.push(name);
        }
    }
    names
}

fn name(device: &cpal::Device) -> Option<String> {
    device.description().ok().map(|d| d.name().to_string())
}

fn find_microphone(wanted: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    // for testing without a microphone: Windows can record what an output device plays
    if cfg!(debug_assertions) && std::env::var_os("LRCGET_TAKE_FROM_OUTPUT").is_some() {
        return host.default_output_device().ok_or_else(|| "There is no output device".to_string());
    }
    if let Some(wanted) = wanted.filter(|w| !w.is_empty()) {
        return host
            .input_devices()
            .map_err(|err| format!("Failed to list the microphones: {err}"))?
            .find(|d| name(d).as_deref() == Some(wanted))
            .ok_or_else(|| format!("The microphone \"{wanted}\" is not connected"));
    }
    host.default_input_device().ok_or_else(|| "There is no microphone".to_string())
}

/// How a take starts, in song seconds. The song plays from `from`, and what is heard before `keep`
/// is thrown away: it's there to catch the tempo.
#[derive(Debug, Clone, Deserialize)]
pub struct Plan {
    pub from: f64,
    pub keep: f64,
    /// Seconds of silence before the song plays, if there's too little of it before the line.
    pub wait: f64,
    /// The first line that is going to be sung.
    pub first: f64,
    pub text: String,
}

pub fn start(
    app: &AppHandle,
    file_path: &str,
    microphone: Option<String>,
    part: Option<String>,
    plan: Plan,
) -> Result<(), String> {
    let folder = takes_folder(app, file_path)?;
    let mut current = current().lock().map_err(|_| "The recorder is broken".to_string())?;
    if current.as_ref().is_some_and(|r| !r.thread.is_finished()) {
        return Err("Already recording".to_string());
    }
    let (stop, stopped) = mpsc::channel();
    let (ready, opened) = mpsc::channel();
    let handle = app.clone();
    // the stream of some systems can't leave the thread that made it
    let thread = std::thread::spawn(move || {
        record(&handle, &folder, microphone.as_deref(), part, plan, &ready, &stopped)
    });
    match opened.recv() {
        Ok(()) => {
            *current = Some(Recording { stop, thread });
            Ok(())
        }
        Err(_) => match thread.join() {
            Ok(Err(err)) => Err(err),
            _ => Err("The recording could not start".to_string()),
        },
    }
}

/// Ends the recording. `None` if there was none, or it was still in the lead-in.
/// `taps`: the syllables tapped meanwhile, to keep them with the take.
pub fn stop(taps: Vec<(f64, f64)>) -> Result<Option<Take>, String> {
    let recording = current().lock().map_err(|_| "The recorder is broken".to_string())?.take();
    let Some(recording) = recording else { return Ok(None) };
    let _ = recording.stop.send(());
    let take = recording.thread.join().map_err(|_| "The recorder stopped working".to_string())??;
    let Some(take) = take else { return Ok(None) };
    if taps.is_empty() { Ok(Some(take)) } else { keep_taps(take, taps).map(Some) }
}

fn keep_taps(mut take: Take, taps: Vec<(f64, f64)>) -> Result<Take, String> {
    take.taps = taps;
    write_info(&take, &Path::new(&take.path).with_extension("json"))?;
    Ok(take)
}

/// The path isn't written: it's known from where the file is.
fn write_info(take: &Take, file: &Path) -> Result<(), String> {
    let info = Take { path: String::new(), ..take.clone() };
    let json = serde_json::to_string_pretty(&info).map_err(|err| err.to_string())?;
    std::fs::write(file, json).map_err(|err| format!("The take could not be saved: {err}"))
}

fn record(
    app: &AppHandle,
    folder: &Path,
    microphone: Option<&str>,
    part: Option<String>,
    plan: Plan,
    ready: &mpsc::Sender<()>,
    stopped: &mpsc::Receiver<()>,
) -> Result<Option<Take>, String> {
    static HEARD: OnceLock<Mutex<Heard>> = OnceLock::new();
    let heard = HEARD.get_or_init(|| {
        Mutex::new(Heard { samples: Vec::new(), last: Instant::now(), error: None })
    });
    if let Ok(mut heard) = heard.lock() {
        *heard = Heard { samples: Vec::new(), last: Instant::now(), error: None };
    }

    let device = find_microphone(microphone)?;
    let config = device
        .default_input_config()
        .or_else(|_| device.default_output_config())
        .map_err(|err| format!("The microphone can't be used: {err}"))?;
    let (rate, channels) = (config.sample_rate() as f64, config.channels() as usize);
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => open::<f32>(&device, &config, channels, heard),
        cpal::SampleFormat::I16 => open::<i16>(&device, &config, channels, heard),
        cpal::SampleFormat::I32 => open::<i32>(&device, &config, channels, heard),
        cpal::SampleFormat::U8 => open::<u8>(&device, &config, channels, heard),
        other => Err(format!("The microphone's format is not supported: {other}")),
    }?;
    stream.play().map_err(|err| format!("The microphone can't be used: {err}"))?;

    // the microphone goes first, or the first words may be lost
    let waiting = Instant::now();
    while heard.lock().map(|h| h.samples.is_empty()).unwrap_or(false) {
        if waiting.elapsed() > Duration::from_secs(3) {
            // an output device gives nothing until something plays
            if std::env::var_os("LRCGET_TAKE_FROM_OUTPUT").is_some() {
                break;
            }
            return Err("The microphone gives no sound. Windows may be blocking it: Settings, Privacy, Microphone".to_string());
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let from = plan.from.max(0.0);
    let speed = with_player(app, |player| player.cue(from).map(|_| player.playback_speed))
        .ok_or("Nothing is playing")?
        .map_err(|err| format!("The song can't be played: {err}"))?;
    let _ = ready.send(());
    let wait = Duration::from_secs_f64(plan.wait.clamp(0.0, 10.0));
    if !wait.is_zero() && !matches!(stopped.recv_timeout(wait), Err(mpsc::RecvTimeoutError::Timeout)) {
        return Ok(None);
    }
    with_player(app, |player| player.resume());

    let mut offsets: Vec<f64> = Vec::new(); // song time of the first sample, each time it was looked at
    let mut shown = 0;
    loop {
        let ended = !matches!(
            stopped.recv_timeout(Duration::from_millis(40)),
            Err(mpsc::RecvTimeoutError::Timeout)
        );
        let song = with_player(app, |player| {
            player.renew_state();
            (matches!(player.status, PlayerStatus::Playing), player.progress)
        });
        let Ok(heard) = heard.lock() else { break };
        let captured = heard.samples.len() as f64 / rate + heard.last.elapsed().as_secs_f64().min(0.1);
        let (playing, progress) = song.unwrap_or((false, 0.0));
        let started = !offsets.is_empty();
        if playing && (started || progress > from + 0.02) && !heard.samples.is_empty() {
            let offset = progress - captured * speed;
            // somebody moved the song: what comes next is another take
            if started && (offset - median(&offsets)).abs() > 0.4 {
                if offsets.len() > 25 {
                    break;
                }
                offsets.clear(); // the seek had not happened yet
            }
            offsets.push(offset);
        }
        if let (true, Some(offset)) = (started, offsets.first()) {
            let step = (rate * POINT) as usize;
            let upto = heard.samples.len() / step;
            shown = shown.max(((plan.keep - offset) / speed / POINT).max(0.0) as usize);
            let peaks: Vec<f32> = (shown..upto).map(|i| peak(&heard.samples[i * step..(i + 1) * step])).collect();
            let at = shown;
            shown = shown.max(upto);
            let _ = app.emit(
                "take-level",
                serde_json::json!({ "from": offset + at as f64 * POINT * speed, "step": POINT * speed, "peaks": peaks }),
            );
        }
        if ended || (started && !playing) || captured > LONGEST || heard.error.is_some() {
            break;
        }
    }
    drop(stream);
    with_player(app, |player| player.pause());
    let _ = app.emit("take-ended", ());

    let mut heard = heard.lock().map_err(|_| "The recorder is broken".to_string())?;
    let samples = std::mem::take(&mut heard.samples);
    if offsets.len() < 5 {
        return heard.error.take().map_or(Ok(None), Err);
    }
    let Some((from, samples)) = without_lead(&samples, rate, median(&offsets), speed, plan.keep) else {
        return Ok(None);
    };
    save(folder, samples, rate as u32, Take {
        id: String::new(),
        part,
        from,
        speed,
        seconds: samples.len() as f64 / rate,
        first: plan.first,
        text: plan.text,
        peak: peak(samples) as f64,
        taps: Vec::new(),
        path: String::new(),
    })
    .map(Some)
}

/// What was heard from `keep` on, and the song seconds where it starts. None: it ended before.
fn without_lead(samples: &[f32], rate: f64, from: f64, speed: f64, keep: f64) -> Option<(f64, &[f32])> {
    let cut = ((keep - from) / speed * rate).max(0.0).round() as usize;
    (cut < samples.len()).then(|| (from + cut as f64 / rate * speed, &samples[cut..]))
}

fn open<T>(
    device: &cpal::Device,
    config: &cpal::SupportedStreamConfig,
    channels: usize,
    heard: &'static Mutex<Heard>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    use cpal::Sample;
    device
        .build_input_stream(
            &config.config(),
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                if let Ok(mut heard) = heard.lock() {
                    heard.samples.extend(data.chunks(channels.max(1)).map(|frame| {
                        frame.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / frame.len() as f32
                    }));
                    heard.last = Instant::now();
                }
            },
            move |err| {
                if let Ok(mut heard) = heard.lock() {
                    heard.error = Some(format!("The microphone stopped: {err}"));
                }
            },
            None,
        )
        .map_err(|err| format!("The microphone can't be used: {err}"))
}

fn with_player<T>(app: &AppHandle, f: impl FnOnce(&mut crate::player::Player) -> T) -> Option<T> {
    let state: State<AppState> = app.state();
    let mut player = state.player.lock().ok()?;
    player.as_mut().map(f)
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0, |top, s| top.max(s.abs()))
}

fn median(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    sorted.get(sorted.len() / 2).copied().unwrap_or(0.0)
}

/// By the song's name and place, not by its content: writing its tags must not lose the takes.
fn takes_folder(app: &AppHandle, file_path: &str) -> Result<PathBuf, String> {
    let source = vocal_stem::normalize_source_path(file_path)?;
    let stem = source.file_stem().unwrap_or_default().to_string_lossy().to_string();
    let key = xxh3_64(source.to_string_lossy().to_lowercase().as_bytes()) as u32;
    let root = app.path().app_data_dir().map_err(|err| format!("There is no app data folder: {err}"))?;
    Ok(root.join("sung takes").join(format!("{} {key:08x}", stem.trim())))
}

fn save(folder: &Path, samples: &[f32], rate: u32, mut take: Take) -> Result<Take, String> {
    let failed = |err: std::io::Error| format!("The take could not be saved: {err}");
    std::fs::create_dir_all(folder).map_err(failed)?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    take.id = format!("{}", now.as_millis());
    let wav = folder.join(format!("{}.wav", take.id));
    let bytes = samples.len() as u32 * 2;
    let mut file = std::io::BufWriter::new(std::fs::File::create(&wav).map_err(failed)?);
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&(36 + bytes).to_le_bytes());
    header.extend_from_slice(b"WAVEfmt ");
    header.extend_from_slice(&16u32.to_le_bytes());
    header.extend_from_slice(&1u16.to_le_bytes()); // PCM
    header.extend_from_slice(&1u16.to_le_bytes()); // mono
    header.extend_from_slice(&rate.to_le_bytes());
    header.extend_from_slice(&(rate * 2).to_le_bytes());
    header.extend_from_slice(&2u16.to_le_bytes());
    header.extend_from_slice(&16u16.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&bytes.to_le_bytes());
    file.write_all(&header).map_err(failed)?;
    for sample in samples {
        file.write_all(&((sample.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).map_err(failed)?;
    }
    file.flush().map_err(failed)?;
    write_info(&take, &wav.with_extension("json"))?;
    take.path = wav.to_string_lossy().to_string();
    Ok(take)
}

fn read_takes(folder: &Path) -> Vec<Take> {
    let mut takes: Vec<Take> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|e| e == "json"))
        .filter_map(|entry| {
            let mut take: Take = serde_json::from_str(&std::fs::read_to_string(entry.path()).ok()?).ok()?;
            let wav = entry.path().with_extension("wav");
            take.path = wav.to_string_lossy().to_string();
            wav.is_file().then_some(take)
        })
        .collect();
    takes.sort_by(|a, b| a.id.cmp(&b.id));
    takes
}

pub fn takes(app: &AppHandle, file_path: &str) -> Result<Vec<Take>, String> {
    Ok(read_takes(&takes_folder(app, file_path)?))
}

fn find_take(folder: &Path, id: &str) -> Result<Take, String> {
    read_takes(folder).into_iter().find(|t| t.id == id).ok_or_else(|| "That take is not there anymore".to_string())
}

pub fn delete(app: &AppHandle, file_path: &str, id: &str) -> Result<(), String> {
    let take = find_take(&takes_folder(app, file_path)?, id)?;
    let wav = PathBuf::from(&take.path);
    std::fs::remove_file(&wav).map_err(|err| format!("The take could not be deleted: {err}"))?;
    let _ = std::fs::remove_file(wav.with_extension("json"));
    Ok(())
}

/// A line to look for in a take.
#[derive(Debug, Clone, Deserialize)]
pub struct Asked {
    pub text: String,
    /// Song seconds where it is now, more or less.
    pub start: Option<f64>,
    /// It overlaps another one, so it may well not be sung.
    #[serde(default)]
    pub optional: bool,
}

const LYRICS: &str = "sung lyrics.json";

/// The song's sung lyrics: the times of the takes, to compare with its own. Only the screen reads them.
pub fn lyrics(app: &AppHandle, file_path: &str) -> Result<serde_json::Value, String> {
    read_lyrics(&takes_folder(app, file_path)?)
}

fn read_lyrics(folder: &Path) -> Result<serde_json::Value, String> {
    let file = folder.join(LYRICS);
    if !file.is_file() {
        return Ok(serde_json::json!([]));
    }
    let text = std::fs::read_to_string(&file).map_err(|err| format!("The sung lyrics could not be read: {err}"))?;
    serde_json::from_str(&text).map_err(|err| format!("The sung lyrics are broken ({}): {err}", file.display()))
}

pub fn save_lyrics(app: &AppHandle, file_path: &str, lines: &serde_json::Value) -> Result<(), String> {
    write_lyrics(&takes_folder(app, file_path)?, lines)
}

fn write_lyrics(folder: &Path, lines: &serde_json::Value) -> Result<(), String> {
    let failed = |err: std::io::Error| format!("The sung lyrics could not be saved: {err}");
    std::fs::create_dir_all(folder).map_err(failed)?;
    let text = serde_json::to_string_pretty(lines).map_err(|err| err.to_string())?;
    let new = folder.join(format!("{LYRICS}.new"));
    std::fs::write(&new, text).map_err(failed)?;
    std::fs::rename(&new, folder.join(LYRICS)).map_err(failed)
}

/// When each of the lines is sung in the song, by a take. None: it isn't in the take.
pub async fn time_lines(app: &AppHandle, file_path: &str, id: &str, lines: Vec<Asked>) -> Result<Timed, String> {
    let take = find_take(&takes_folder(app, file_path)?, id)?;
    let voice = vocal_stem::find_existing_vocal_stem(app, file_path)?;
    let measuring = {
        let take = take.clone();
        tokio::task::spawn_blocking(move || voice.and_then(|voice| measure_delay(&take, &voice)))
    };
    let placed = place(&take, &lines).await?;
    let measured = measuring.await.ok().flatten();
    let delay = measured.unwrap_or(USUAL_DELAY * take.speed);
    let song = |t: f64| (take.from + t * take.speed - delay).max(0.0);
    Ok(Timed {
        voice: placed.voice.into_iter().map(|[a, b]| [song(a), song(b)]).collect(),
        lines: placed
            .lines
            .into_iter()
            .map(|line| {
                line.map(|(start, end, clear, words)| SungLine {
                    start: song(start),
                    end: song(end),
                    clear,
                    words: words.into_iter().map(|[a, b]| [song(a), song(b)]).collect(),
                })
            })
            .collect(),
        delay,
        measured: measured.is_some(),
    })
}

/// The words of some phrases of a take, guessed. `phrases` are song seconds, with `delay` taken off;
/// `lines` are the song's, to know the language.
pub async fn hear(
    app: &AppHandle,
    file_path: &str,
    id: &str,
    phrases: &[[f64; 2]],
    delay: f64,
    lines: &[String],
) -> Result<Vec<String>, String> {
    #[derive(Deserialize)]
    struct Heard {
        texts: Vec<String>,
    }
    let take = find_take(&takes_folder(app, file_path)?, id)?;
    let in_take = |t: f64| ((t + delay - take.from) / take.speed).max(0.0);
    let listen: Vec<_> = phrases.iter().map(|[a, b]| [in_take(*a), in_take(*b)]).collect();
    let lines: Vec<_> = lines.iter().map(|text| serde_json::json!({ "text": text })).collect();
    let about = Path::new(file_path).file_stem().map(|name| name.to_string_lossy().into_owned());
    let job = serde_json::json!({ "audio": take.path, "lines": lines, "listen": listen, "about": about });
    run_script::<Heard>(job).await.map(|heard| heard.texts)
}

/// A line to be timed by the song's own voice, which has it between `from` and `to`. Song seconds.
#[derive(Debug, Serialize, Deserialize)]
pub struct Near {
    pub text: String,
    pub start: f64,
    pub from: f64,
    pub to: f64,
}

/// When each of the lines is sung in the song, by its vocal stem as if it was a take. None: nobody sings there.
pub async fn time_by_stem(app: &AppHandle, file_path: &str, lines: &[Near]) -> Result<Vec<Option<SungLine>>, String> {
    #[derive(Deserialize)]
    struct Found {
        each: Vec<Option<PlacedLine>>,
    }
    let voice = vocal_stem::find_existing_vocal_stem(app, file_path)?.ok_or("Separate the vocals first")?;
    let found: Found = run_script(serde_json::json!({ "audio": voice, "each": lines })).await?;
    let line = |(start, end, clear, words)| SungLine { start, end, clear, words };
    Ok(found.each.into_iter().map(|each| each.map(line)).collect())
}

type PlacedLine = (f64, f64, f64, Vec<[f64; 2]>);

#[derive(Deserialize)]
struct Placed {
    lines: Vec<Option<PlacedLine>>,
    voice: Vec<[f64; 2]>,
}

async fn place(take: &Take, lines: &[Asked]) -> Result<Placed, String> {
    let lines: Vec<_> = lines
        .iter()
        .map(|line| {
            let start = line.start.map(|t| (t - take.from) / take.speed);
            serde_json::json!({ "text": line.text, "start": start, "optional": line.optional })
        })
        .collect();
    run_script(serde_json::json!({ "audio": take.path, "lines": lines })).await
}

async fn run_script<T: serde::de::DeserializeOwned>(job: serde_json::Value) -> Result<T, String> {
    use tokio::io::AsyncWriteExt;
    let job = job.to_string();
    let mut problem = "Python was not found".to_string();
    for program in ["python", "python3", "py"] {
        let mut command = tokio::process::Command::new(program);
        command
            .args(["-c", SCRIPT])
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x08000000); // no console window
        let Ok(mut child) = command.spawn() else { continue };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(job.as_bytes()).await;
        }
        let output = child.wait_with_output().await.map_err(|err| format!("Python failed: {err}"))?;
        if output.status.success() {
            return serde_json::from_slice(&output.stdout).map_err(|err| format!("Python answered something else: {err}"));
        }
        let error = String::from_utf8_lossy(&output.stderr);
        problem = error.trim().lines().last().unwrap_or("Python failed").to_string();
        if !problem.contains("No module named") && !problem.contains("was not found") {
            return Err(problem);
        }
    }
    Err(format!("{problem}. Timing the lines needs Python with torch and torchaudio (the ones Demucs uses)."))
}

/// How many seconds of song the singer is behind the song's own voice: where the rises of
/// both get along best. None if nowhere do they clearly.
fn measure_delay(take: &Take, voice: &Path) -> Option<f64> {
    let read = |path: &Path, from: f64, to: f64| {
        decoder::decode_slice(path, (from * 1000.0) as i64, (to * 1000.0) as i64).ok()
    };
    let mine = read(Path::new(&take.path), 0.0, take.seconds + 1.0)?;
    let start = take.from.max(0.0);
    let theirs = read(voice, start, take.from + take.seconds * take.speed + 1.0)?;
    // both in song time, from `start`
    let mine = rises(&mine.samples, mine.sample_rate, take.speed, (start - take.from) / take.speed);
    let theirs = rises(&theirs.samples, theirs.sample_rate, 1.0, 0.0);
    best_delay(&mine, &theirs)
}

/// How many seconds the taps are behind the voice's syllables.
pub fn tap_delay(app: &AppHandle, file_path: &str, taps: &[f64]) -> Result<Option<f64>, String> {
    let voice = vocal_stem::find_existing_vocal_stem(app, file_path)?;
    Ok(voice.and_then(|voice| taps_behind(taps, &voice)))
}

fn taps_behind(taps: &[f64], voice: &Path) -> Option<f64> {
    if taps.len() < 8 {
        return None;
    }
    let start = (taps.iter().cloned().fold(f64::INFINITY, f64::min) - 1.0).max(0.0);
    let end = taps.iter().cloned().fold(0.0, f64::max) + 1.0;
    let theirs = decoder::decode_slice(voice, (start * 1000.0) as i64, (end * 1000.0) as i64).ok()?;
    let theirs = rises(&theirs.samples, theirs.sample_rate, 1.0, 0.0);
    // fingers aren't exact: each tap counts for some 50 ms around it too
    let mut mine = vec![0.0f64; ((end - start) / POINT) as usize + 1];
    for tap in taps {
        let at = ((tap - start) / POINT).round() as i64;
        for off in -5..=5i64 {
            if let Some(x) = usize::try_from(at + off).ok().and_then(|i| mine.get_mut(i)) {
                *x = x.max(1.0 - off.abs() as f64 / 6.0);
            }
        }
    }
    best_delay(&mine, &theirs)
}

/// How much louder it gets at each `POINT` of song.
fn rises(samples: &[f32], rate: u32, speed: f64, skip: f64) -> Vec<f64> {
    let step = POINT / speed * rate as f64;
    let first = (skip * rate as f64) as usize;
    let count = (samples.len().saturating_sub(first) as f64 / step) as usize;
    let loud: Vec<f64> = (0..count)
        .map(|i| {
            let part = &samples[first + (i as f64 * step) as usize..first + ((i + 1) as f64 * step) as usize];
            let energy = part.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / part.len().max(1) as f64;
            10.0 * (energy + 1e-10).log10()
        })
        .collect();
    let mut sorted = loud.clone();
    sorted.sort_by(f64::total_cmp);
    let floor = sorted.get(sorted.len() * 98 / 100).copied().unwrap_or(0.0) - 35.0;
    let smooth: Vec<f64> = (0..count)
        .map(|i| {
            let part = &loud[i.saturating_sub(2)..(i + 3).min(count)];
            part.iter().map(|l| l.max(floor) - floor).sum::<f64>() / part.len() as f64
        })
        .collect();
    (0..count).map(|i| if i < 4 { 0.0 } else { (smooth[i] - smooth[i - 4]).max(0.0) }).collect()
}

fn best_delay(mine: &[f64], theirs: &[f64]) -> Option<f64> {
    let score = |delay: i64| {
        let (mut both, mut a, mut b) = (0.0, 0.0, 0.0);
        for (i, y) in theirs.iter().enumerate() {
            if let Some(x) = usize::try_from(i as i64 + delay).ok().and_then(|j| mine.get(j)) {
                both += x * y;
                a += x * x;
                b += y * y;
            }
        }
        both / (a * b).sqrt().max(1e-9)
    };
    let scores: Vec<f64> = (-100..=150).map(score).collect();
    // early by 0.2 s at most, late by 0.7 s at most; the rest tells how much is chance
    let (best, top) = (80..=170).map(|i| (i, scores[i as usize])).max_by(|a, b| a.1.total_cmp(&b.1))?;
    let mean = scores.iter().sum::<f64>() / scores.len() as f64;
    let spread = (scores.iter().map(|s| (s - mean).powi(2)).sum::<f64>() / scores.len() as f64).sqrt();
    (best > 80 && best < 170 && top > mean + 2.5 * spread).then(|| (best - 100) as f64 * POINT)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Somebody "singing" at these times: (start, length).
    fn voice(notes: &[(f64, f64)], rate: u32, seconds: f64, speed: f64, late: f64) -> Vec<f32> {
        let mut out = vec![0.0; (seconds * rate as f64) as usize];
        for (start, length) in notes {
            let (a, b) = ((start + late) / speed, (start + length + late) / speed);
            for i in (a * rate as f64) as usize..((b * rate as f64) as usize).min(out.len()) {
                out[i] = ((i as f64 / rate as f64 * 220.0 * std::f64::consts::TAU).sin() * 0.4) as f32;
            }
        }
        out
    }

    const NOTES: [(f64, f64); 9] = [
        (1.0, 0.3), (1.5, 0.2), (2.1, 0.7), (4.0, 0.2), (4.35, 0.5), (6.2, 0.3), (7.0, 0.9), (8.4, 0.2), (9.1, 0.4),
    ];

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("lrcget-takes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        folder
    }

    fn take(from: f64, speed: f64, seconds: f64) -> Take {
        Take { id: String::new(), part: Some("🐼".into()), from, speed, seconds, first: 1.0, text: "Yo".into(), peak: 0.4, taps: Vec::new(), path: String::new() }
    }

    #[test]
    fn a_take_is_saved_listed_and_measured() {
        let folder = folder("saved");
        for (speed, late) in [(1.0, 0.23), (0.75, 0.12)] {
            // the recording starts 0.5 s of song before it, at another sample rate than the voice
            let sung: Vec<(f64, f64)> = NOTES.iter().map(|(a, l)| (a + 0.5, *l)).collect();
            let seconds = 11.0 / speed;
            let mine = save(&folder, &voice(&sung, 48_000, seconds, speed, late), 48_000, take(-0.5, speed, seconds)).unwrap();
            let theirs = save(&folder.join("voice"), &voice(&NOTES, 44_100, 11.0, 1.0, 0.0), 44_100, take(0.0, 1.0, 11.0)).unwrap();
            let delay = measure_delay(&mine, Path::new(&theirs.path)).unwrap();
            assert!((delay - late).abs() < 0.021, "{delay} {late}");
            std::thread::sleep(Duration::from_millis(2));
        }
        let takes = read_takes(&folder);
        assert_eq!(takes.len(), 2);
        assert_eq!(takes[0].part.as_deref(), Some("🐼"));
        assert!(takes[0].taps.is_empty());
        keep_taps(takes[0].clone(), vec![(1.0, 1.1), (1.2, 1.5)]).unwrap();
        let again = find_take(&folder, &takes[0].id).unwrap();
        assert_eq!((again.taps.len(), again.taps[1], &again.path), (2, (1.2, 1.5), &takes[0].path));
        assert!(find_take(&folder, "nope").is_err());
        assert_eq!(read_lyrics(&folder).unwrap(), serde_json::json!([]));
        let sung = serde_json::json!([{ "text": "🐼Yo sé", "start": 1.2 }]);
        write_lyrics(&folder, &sung).unwrap();
        assert_eq!(read_lyrics(&folder).unwrap(), sung);
        assert_eq!(read_takes(&folder).len(), 2); // it isn't taken for a take
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_lead_in_is_not_kept() {
        let samples: Vec<f32> = (0..1000).map(|i| i as f32).collect();
        let (from, kept) = without_lead(&samples, 100.0, 5.0, 0.5, 7.0).unwrap();
        assert_eq!((from, kept.len(), kept[0]), (7.0, 600, 400.0));
        let (from, kept) = without_lead(&samples, 100.0, 5.0, 1.0, 2.0).unwrap();
        assert_eq!((from, kept.len()), (5.0, 1000));
        assert!(without_lead(&samples, 100.0, 5.0, 1.0, 15.0).is_none());
    }

    #[test]
    fn taps_are_measured_too() {
        let folder = folder("taps");
        let voice = save(&folder, &voice(&NOTES, 44_100, 11.0, 1.0, 0.0), 44_100, take(0.0, 1.0, 11.0)).unwrap();
        for late in [-0.06, 0.14] {
            let uneven = [0.01, -0.02, 0.02, 0.0, -0.01, 0.015, 0.0, -0.015, 0.01];
            let taps: Vec<f64> = NOTES.iter().zip(uneven).map(|((t, _), u)| t + late + u).collect();
            let delay = taps_behind(&taps, Path::new(&voice.path)).unwrap();
            assert!((delay - late).abs() < 0.035, "{delay} {late}");
        }
        assert_eq!(taps_behind(&[1.0, 2.0], Path::new(&voice.path)), None);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn nothing_in_common_gives_no_delay() {
        let folder = folder("other");
        let mine = save(&folder, &voice(&[(5.0, 3.0)], 48_000, 11.0, 1.0, 0.0), 48_000, take(0.0, 1.0, 11.0)).unwrap();
        let silence = save(&folder.join("voice"), &vec![0.0; 480_000], 48_000, take(0.0, 1.0, 10.0)).unwrap();
        assert_eq!(measure_delay(&mine, Path::new(&silence.path)), None);
        let _ = std::fs::remove_dir_all(&folder);
    }
}
