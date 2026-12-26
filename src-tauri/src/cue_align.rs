//! Matches beats marked by hand with what is heard in the Demucs stems: which
//! stem (or drum) they follow, and where exactly its hits start.
//!
//! People mark a whole passage a bit late or early and each beat a bit off, so
//! a passage is first compared as a whole, moved by up to ~100 ms, and then
//! every beat goes to the hit it belongs to.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::light_cues::{self, detect_onsets, detector, round_ms, Detector, HOP_SECONDS};
use crate::{decoder, vocal_stem};

/// Beat types that can be suggested: those with a stem of their own.
const SUGGESTED: [&str; 5] = ["kick", "drums", "bass", "vocals", "other"];
const SENSITIVITY: f64 = 0.7;
/// How far from a hit a beat may be, once the passage as a whole is moved.
const REACH: f64 = 0.07;
/// Weaker matches than this are no evidence at all.
const MIN_SCORE: f64 = 0.08;
/// Beats held longer than this follow something that sounds long: a voice.
const LONG_BEAT: f64 = 0.2;
/// Another type has to fit a part this much worse than its own for the part to
/// be cut from the rest by what is heard, and the part needs this many beats.
const CUT_RATIO: f64 = 0.45;
const CUT_BEATS: usize = 3;
/// And both parts have to match their type at least this well: long passages
/// that fit nothing were cut all over.
const CUT_SCORE: f64 = 0.2;
/// "other" is what is left of every instrument, so when all of them hit
/// together it is the least useful answer.
const OTHER_WEIGHT: f64 = 0.8;
const DEFAULT_LENGTH: f64 = 0.08;
/// The editor saves tapped beats with a flash of up to this (`beatLength`).
const TAP_LENGTH: f64 = 0.15;

#[derive(Clone, Deserialize)]
pub struct Marked {
    pub source: String,
    pub beats: Vec<f64>, // sorted
    #[serde(default)]
    pub lengths: Vec<Option<f64>>,
}

#[derive(Debug, Serialize)]
pub struct Suggestion {
    pub source: &'static str,
    pub score: f64,
}

#[derive(Debug, Serialize)]
pub struct Match {
    /// Best first; empty if nothing matches or the stems are missing.
    pub suggestions: Vec<Suggestion>,
    /// What `beats` was aligned to: the section's own type, or the best
    /// suggestion for a manual one. None = nothing to align to.
    pub source: Option<String>,
    pub beats: Vec<f64>,
    /// How many beats found their hit.
    pub matched: usize,
    /// Beats (indices) where another type begins: the section mixes several.
    pub cuts: Vec<usize>,
}

/// The hits of one source in the whole song. Strengths and loudness are
/// relative to the loud parts of that source (1 = its 95th percentile).
struct Hits {
    times: Vec<f64>,
    strengths: Vec<f64>,
    loudness: Vec<f64>,
}

fn relative(values: Vec<f64>) -> Vec<f64> {
    let mut sorted = values.clone();
    sorted.sort_by(f64::total_cmp);
    let top = sorted.get(sorted.len().saturating_sub(1) * 95 / 100).copied().unwrap_or(0.0);
    if top <= 0.0 {
        return vec![0.0; values.len()];
    }
    values.into_iter().map(|v| v / top).collect()
}

impl Hits {
    fn hear(samples: &[f32], sample_rate: u32, det: &Detector) -> Self {
        let heard = detect_onsets(samples, sample_rate, det, SENSITIVITY);
        let mut hits: Vec<(f64, f64)> = heard.onsets.iter().map(|o| (o.time, o.strength)).collect();
        hits.sort_by(|a, b| a.0.total_cmp(&b.0));
        Hits {
            times: hits.iter().map(|h| h.0).collect(),
            strengths: relative(hits.iter().map(|h| h.1).collect()),
            loudness: relative(heard.loudness),
        }
    }

    fn weight(&self, hit: usize) -> f64 {
        (0.4 + self.strengths[hit]).min(1.0)
    }

    fn nearest(&self, time: f64) -> Option<usize> {
        let after = self.times.partition_point(|t| *t < time);
        let candidates = [after.checked_sub(1), (after < self.times.len()).then_some(after)];
        candidates
            .into_iter()
            .flatten()
            .min_by(|a, b| (self.times[*a] - time).abs().total_cmp(&(self.times[*b] - time).abs()))
    }

    /// The move of the whole passage that puts its beats on hits best, and how
    /// well it does (0..1). Small moves are likelier.
    fn best_move(&self, beats: &[f64]) -> (f64, f64) {
        (-20..=12)
            .map(|step| {
                let by = step as f64 * 0.005;
                let sum: f64 = beats
                    .iter()
                    .filter_map(|beat| self.nearest(beat + by).map(|hit| (beat + by, hit)))
                    .map(|(at, hit)| bell(self.times[hit] - at, 0.025) * self.weight(hit))
                    .sum();
                (by, sum / beats.len() as f64 * bell(by + 0.015, 0.05))
            })
            .fold((0.0, 0.0), |best, now| if now.1 > best.1 { now } else { best })
    }

    /// How likely `beats` were marked listening to this source (0..1): they
    /// fall on its hits, it has no other strong hits in between, and it's loud
    /// enough there to be more than what leaked from the other stems.
    fn score(&self, marked: &Marked, source: &str) -> f64 {
        let beats = &marked.beats;
        let (by, on_hits) = self.best_move(beats);
        if self.times.len() < 2 || on_hits <= 0.0 {
            return 0.0;
        }

        let (first, last) = (beats[0] + by - 0.05, beats[beats.len() - 1] + by + 0.05);
        let (mut all, mut used) = (0.0, 0.0);
        for (time, strength) in self.times.iter().zip(&self.strengths) {
            if *time >= first && *time <= last {
                let off = beats.iter().map(|b| (b + by - time).abs()).fold(f64::INFINITY, f64::min);
                all += strength;
                used += strength * bell(off, 0.03);
            }
        }
        let marked_part = if all > 0.0 { used / all } else { 0.0 };

        let length = |i: usize| marked.lengths.get(i).copied().flatten().unwrap_or(DEFAULT_LENGTH);
        let level = beats
            .iter()
            .enumerate()
            .map(|(i, beat)| {
                let from = (((beat + by) / HOP_SECONDS).max(0.0) as usize).min(self.loudness.len() - 1);
                let to = (((beat + by + length(i)) / HOP_SECONDS).max(0.0) as usize)
                    .clamp(from, self.loudness.len() - 1);
                self.loudness[from..=to].iter().sum::<f64>() / (to - from + 1) as f64
            })
            .sum::<f64>()
            / beats.len() as f64;

        let mut lengths: Vec<f64> = (0..beats.len()).map(length).collect();
        lengths.sort_by(f64::total_cmp);
        let held = lengths[lengths.len() / 2] > LONG_BEAT;

        let mut fit = on_hits * marked_part.max(0.02);
        if held && source == "vocals" {
            fit = fit.sqrt(); // sung notes start softly, so their hits are vague
        }
        // the bass usually plays along with whatever people follow
        let likely = match source {
            "kick" | "drums" | "bass" if held => 0.5,
            "bass" => 0.65,
            _ => 1.0,
        };
        fit * level.clamp(0.0, 1.0).powf(0.3) * likely
    }

    /// The beats on their hits, in the same order, never two on the same hit.
    /// A beat without a hit follows the others if at least half have one.
    fn align(&self, beats: &[f64]) -> (Vec<f64>, usize) {
        let (by, _) = self.best_move(beats);
        let mut next = 0;
        let hits: Vec<Option<usize>> = beats
            .iter()
            .map(|beat| {
                let at = beat + by;
                let hit = (next..self.times.len())
                    .skip_while(|i| self.times[*i] <= at - REACH)
                    .take_while(|i| self.times[*i] < at + REACH)
                    .max_by(|a, b| {
                        let fit = |i: usize| bell(self.times[i] - at, 0.03) * self.weight(i);
                        fit(*a).total_cmp(&fit(*b))
                    });
                if let Some(hit) = hit {
                    next = hit + 1;
                }
                hit
            })
            .collect();

        let matched = hits.iter().flatten().count();
        let rest = if matched * 2 >= beats.len() { by } else { 0.0 };
        let mut aligned: Vec<f64> = Vec::with_capacity(beats.len());
        for (beat, hit) in beats.iter().zip(&hits) {
            let time = hit.map_or(beat + rest, |hit| self.times[hit]).max(0.0);
            // a beat that stayed may be overtaken by a neighbour that moved
            let time = aligned.last().map_or(time, |last| time.max(last + 0.02));
            aligned.push(round_ms(time));
        }
        (aligned, matched)
    }
}

fn bell(distance: f64, width: f64) -> f64 {
    (-(distance / width).powi(2) / 2.0).exp()
}

fn has_all(sources: &HashMap<&str, Arc<Hits>>) -> bool {
    SUGGESTED.iter().all(|source| sources.contains_key(source))
}

/// Types by how well they fit, best first; none without all the stems.
fn suggest(marked: &Marked, sources: &HashMap<&str, Arc<Hits>>) -> Vec<Suggestion> {
    // comparing sources only makes sense with all of them
    if marked.beats.is_empty() || !has_all(sources) {
        return Vec::new();
    }
    let mut suggestions: Vec<Suggestion> = Vec::new();
    for source in SUGGESTED {
        let score = sources[source].score(marked, source);
        if score >= MIN_SCORE {
            let score = if source == "other" { score * OTHER_WEIGHT } else { score };
            suggestions.push(Suggestion { source, score: round_ms(score) });
        }
    }
    suggestions.sort_by(|a, b| b.score.total_cmp(&a.score));
    suggestions
}

impl Marked {
    fn part(&self, from: usize, to: usize) -> Marked {
        Marked {
            source: self.source.clone(),
            beats: self.beats[from..to].to_vec(),
            lengths: (from..to).map(|i| self.lengths.get(i).copied().flatten()).collect(),
        }
    }

    fn is_held(&self, beat: usize) -> bool {
        self.lengths.get(beat).copied().flatten().is_some_and(|length| length > TAP_LENGTH + 1e-6)
    }

    /// From held beats to taps at `beat`, or the other way, with enough of each.
    fn changes_hold(&self, beat: usize) -> bool {
        let before = self.is_held(beat - 1);
        beat >= CUT_BEATS
            && beat + CUT_BEATS <= self.beats.len()
            && (beat - CUT_BEATS..beat).all(|i| self.is_held(i) == before)
            && (beat..beat + CUT_BEATS).all(|i| self.is_held(i) != before)
    }
}

// a kick is part of the drums: those two are never told apart by a cut
fn family(source: &'static str) -> &'static str {
    if source == "kick" { "drums" } else { source }
}

/// How much of the best type's score the best of `other`'s family gets.
fn rival(suggestions: &[Suggestion], other: &str) -> f64 {
    let score = suggestions.iter().find(|s| family(s.source) == other).map_or(0.0, |s| s.score);
    score / suggestions[0].score
}

/// Where a passage changes from one type to another: where each side clearly
/// sounds like something the other doesn't. People hold the key for a voice and
/// tap for a clap, but they also tap the short syllables of a voice, so that
/// alone only decides without the stems.
fn find_cuts(marked: &Marked, sources: &HashMap<&str, Arc<Hits>>) -> Vec<usize> {
    let count = marked.beats.len();
    let mut cuts = Vec::new();
    if has_all(sources) {
        cut_by_sound(marked, 0, count, sources, &mut cuts);
        cuts.sort_unstable();
    } else {
        cuts.extend((CUT_BEATS..(count + 1).saturating_sub(CUT_BEATS)).filter(|&i| marked.changes_hold(i)));
    }
    cuts
}

fn cut_by_sound(
    marked: &Marked,
    from: usize,
    to: usize,
    sources: &HashMap<&str, Arc<Hits>>,
    cuts: &mut Vec<usize>,
) {
    let mut best: Option<(f64, usize)> = None;
    for cut in from + CUT_BEATS..(to + 1).saturating_sub(CUT_BEATS) {
        let left = suggest(&marked.part(from, cut), sources);
        let right = suggest(&marked.part(cut, to), sources);
        let (Some(l), Some(r)) = (left.first(), right.first()) else { continue };
        if family(l.source) == family(r.source) {
            continue;
        }
        let worst = rival(&left, family(r.source)).max(rival(&right, family(l.source)));
        if worst < CUT_RATIO && l.score.min(r.score) >= CUT_SCORE {
            let pause = (marked.beats[cut] - marked.beats[cut - 1]).min(1.0);
            let hold = if marked.changes_hold(cut) { 2.0 } else { 1.0 };
            let quality = (1.0 - worst) * pause * hold;
            if best.map_or(true, |(other, _)| quality > other) {
                best = Some((quality, cut));
            }
        }
    }
    if let Some((_, cut)) = best {
        cuts.push(cut);
        cut_by_sound(marked, from, cut, sources, cuts);
        cut_by_sound(marked, cut, to, sources, cuts);
    }
}

fn match_section(marked: &Marked, sources: &HashMap<&str, Arc<Hits>>) -> Match {
    let suggestions = suggest(marked, sources);
    let cuts = find_cuts(marked, sources);

    let source = match marked.source.as_str() {
        "manual" => suggestions.first().map(|s| s.source.to_string()),
        own => Some(own.to_string()),
    };
    let Some((source, hits)) = source.and_then(|s| sources.get(s.as_str()).map(|h| (s.clone(), h))) else {
        return Match { suggestions, source: None, beats: marked.beats.clone(), matched: 0, cuts };
    };
    if marked.beats.is_empty() {
        return Match { suggestions, source: None, beats: Vec::new(), matched: 0, cuts };
    }
    let (beats, matched) = hits.align(&marked.beats);
    Match { suggestions, source: Some(source), beats, matched, cuts }
}

// The hits of the song being edited, by file and source: the editor asks again
// after every change.
type Cache = HashMap<(PathBuf, &'static str), Arc<Hits>>;

fn cached_hits(files: Vec<(&'static str, PathBuf)>) -> Result<HashMap<&'static str, Arc<Hits>>, String> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    // held while listening, so two requests don't do the same work
    let mut cache = CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    cache.retain(|(path, _), _| files.iter().any(|(_, wanted)| wanted == path));

    let missing: Vec<&(&'static str, PathBuf)> =
        files.iter().filter(|(source, path)| !cache.contains_key(&(path.clone(), *source))).collect();
    let heard: Vec<Result<Hits, String>> = std::thread::scope(|scope| {
        let threads: Vec<_> =
            missing.iter().map(|(source, path)| scope.spawn(move || hear_file(source, path))).collect();
        threads
            .into_iter()
            .map(|thread| thread.join().unwrap_or_else(|_| Err("Listening to a stem failed".to_string())))
            .collect()
    });
    for ((source, path), hits) in missing.into_iter().zip(heard) {
        cache.insert((path.clone(), *source), Arc::new(hits?));
    }
    Ok(files
        .into_iter()
        .map(|(source, path)| (source, cache[&(path, source)].clone()))
        .collect())
}

fn hear_file(source: &str, path: &Path) -> Result<Hits, String> {
    const WHOLE_SONG_MS: i64 = 4 * 60 * 60 * 1000;
    let audio = decoder::decode_slice(path, 0, WHOLE_SONG_MS)
        .map_err(|err| format!("Failed to decode {}: {err}", path.display()))?;
    Ok(Hits::hear(&audio.samples, audio.sample_rate, &detector(source)?))
}

/// Suggested types and aligned beats of every section, from the stems already
/// on disk (nothing is separated here).
pub async fn match_beats(app: &AppHandle, file_path: &str, sections: Vec<Marked>) -> Result<Vec<Match>, String> {
    let stems = light_cues::existing_stems(app, file_path)?;
    let mut files: Vec<(&'static str, PathBuf)> = Vec::new();
    for source in SUGGESTED {
        if let Some(path) = detector(source)?.stem.and_then(|stem| stems.get(stem)) {
            files.push((source, PathBuf::from(path)));
        }
    }
    if sections.iter().any(|section| section.source == "mix") {
        files.push(("mix", vocal_stem::normalize_source_path(file_path)?));
    }

    tokio::task::spawn_blocking(move || {
        let sources = cached_hits(files)?;
        Ok(sections.iter().map(|section| match_section(section, &sources)).collect())
    })
    .await
    .map_err(|err| format!("Matching the beats failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hits(times: &[f64]) -> Arc<Hits> {
        Arc::new(Hits {
            times: times.to_vec(),
            strengths: vec![1.0; times.len()],
            loudness: vec![1.0; 4000],
        })
    }

    fn song() -> HashMap<&'static str, Arc<Hits>> {
        HashMap::from([
            ("kick", hits(&[1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0])),
            ("drums", hits(&[1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0])),
            ("bass", hits(&[1.12, 1.9, 2.62])),
            ("vocals", hits(&[1.33, 2.18, 2.9])),
            ("other", hits(&[8.0, 9.0])),
        ])
    }

    fn marked(source: &str, beats: &[f64], length: Option<f64>) -> Marked {
        Marked { source: source.into(), beats: beats.to_vec(), lengths: vec![length; beats.len()] }
    }

    #[test]
    fn suggests_the_source_whose_hits_were_marked() {
        let sources = song();
        let best = |beats: &[f64]| match_section(&marked("manual", beats, None), &sources).suggestions[0].source;
        assert_eq!(best(&[1.03, 1.55, 2.02, 2.54]), "kick");
        assert_eq!(best(&[1.03, 1.27, 1.54, 1.77, 2.02]), "drums");
        assert_eq!(best(&[1.15, 1.92, 2.67]), "bass");
        assert_eq!(best(&[1.38, 2.2, 2.95]), "vocals");
        assert!(match_section(&marked("manual", &[20.0, 21.0], None), &sources).suggestions.is_empty());
    }

    #[test]
    fn puts_late_beats_on_the_hits_of_the_sections_type() {
        let sources = song();
        let found = match_section(&marked("vocals", &[1.38, 2.2, 2.97], Some(0.4)), &sources);
        assert_eq!(found.source.as_deref(), Some("vocals"));
        assert_eq!((found.beats, found.matched), (vec![1.33, 2.18, 2.9], 3));
        // its own type decides, whatever is suggested
        assert_eq!(match_section(&marked("bass", &[1.15, 1.93], None), &sources).beats, vec![1.12, 1.9]);
    }

    #[test]
    fn beats_without_a_hit_follow_the_others_and_keep_the_order() {
        let sources = song();
        let found = match_section(&marked("kick", &[1.04, 1.54, 1.8, 2.04], None), &sources);
        assert_eq!(found.matched, 3);
        assert!((found.beats[2] - 1.77).abs() < 0.02, "{:?}", found.beats);
        // far from everything: left alone
        assert_eq!(match_section(&marked("other", &[1.0, 2.0], None), &sources).beats, vec![1.0, 2.0]);
        // two beats never end on the same hit
        let close = match_section(&marked("kick", &[1.98, 2.03], None), &sources).beats;
        assert!(close[1] > close[0], "{close:?}");
    }

    #[test]
    fn cuts_where_the_type_changes() {
        let sources = HashMap::from([
            ("kick", hits(&[20.0, 21.0])),
            ("drums", hits(&[4.0, 4.2, 4.4, 9.0])),
            ("bass", hits(&[20.0, 21.0])),
            ("vocals", hits(&[1.0, 1.5, 2.0, 12.0])),
            ("other", hits(&[20.0, 21.0])),
        ]);
        let beats = [1.03, 1.52, 2.03, 4.02, 4.23, 4.44];
        let cuts = |lengths: &[Option<f64>], sources: &HashMap<&str, Arc<Hits>>| {
            let section = Marked { source: "manual".into(), beats: beats.to_vec(), lengths: lengths.to_vec() };
            match_section(&section, sources).cuts
        };
        let (held, tap) = (Some(0.4), None);
        assert_eq!(cuts(&[held, held, held, tap, tap, tap], &sources), vec![3]);
        // a saved tap has a short length
        assert_eq!(cuts(&[held, held, held, Some(0.15), Some(0.15), Some(0.13)], &HashMap::new()), vec![3]);
        // by the sound alone
        assert_eq!(cuts(&[tap; 6], &sources), vec![3]);
        // without stems, held or tapped is all there is
        assert_eq!(cuts(&[held, held, held, tap, tap, tap], &HashMap::new()), vec![3]);
        assert!(cuts(&[tap; 6], &HashMap::new()).is_empty());
        // a single tap among held beats is not a change
        assert!(cuts(&[held, held, held, held, held, tap], &HashMap::new()).is_empty());
        // two taps are too little to tell, whatever they sound like
        let short = [2.03, 4.02, 4.23, 4.44, 4.6];
        let few = |sources: &HashMap<&str, Arc<Hits>>| {
            let section = Marked {
                source: "manual".into(),
                beats: short[..].to_vec(),
                lengths: vec![tap, tap, held, held, held],
            };
            match_section(&section, sources).cuts
        };
        assert!(few(&sources).is_empty() && few(&HashMap::new()).is_empty());
        // nothing heard on one side is no evidence of another type
        let mut quiet = sources.clone();
        quiet.insert("drums", hits(&[20.0, 21.0]));
        assert!(cuts(&[held, held, held, tap, tap, tap], &quiet).is_empty());
        // the same instrument, held or not, stays together
        let mut drums = sources.clone();
        drums.insert("drums", hits(&[1.0, 1.5, 2.0, 4.0, 4.2, 4.4]));
        drums.insert("vocals", hits(&[20.0, 21.0]));
        assert!(cuts(&[held, held, held, tap, tap, tap], &drums).is_empty());
    }

    #[test]
    fn without_all_stems_nothing_is_suggested() {
        let mut sources = song();
        sources.remove("bass");
        let found = match_section(&marked("manual", &[1.03, 1.55], None), &sources);
        assert!(found.suggestions.is_empty() && found.source.is_none());
        assert_eq!(match_section(&marked("kick", &[1.03, 1.55], None), &sources).beats, vec![1.0, 1.5]);
    }

    /// With real songs: CUE_CHECK = lines of `stems folder<TAB>cue file`.
    /// `cargo test real_songs -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_songs() {
        let list = std::fs::read_to_string(std::env::var("CUE_CHECK").unwrap()).unwrap();
        for line in list.lines() {
            let (stems, cues) = line.split_once('\t').unwrap();
            let cues: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(cues).unwrap()).unwrap();
            let files = SUGGESTED
                .iter()
                .map(|s| (*s, Path::new(stems).join(format!("{}.wav", detector(s).unwrap().stem.unwrap()))))
                .collect();
            let begun = std::time::Instant::now();
            let sources = cached_hits(files).unwrap();
            println!("{} ({:?})", cues["title"], begun.elapsed());
            for section in cues["sections"].as_array().unwrap() {
                let marked: Marked = serde_json::from_value(section.clone()).unwrap();
                let found = match_section(&marked, &sources);
                let moved: Vec<i64> =
                    found.beats.iter().zip(&marked.beats).map(|(a, b)| ((a - b) * 1000.0).round() as i64).collect();
                println!("  {:.1} {} {:?} cuts {:?} {:?} {}/{} {:?}", marked.beats[0], marked.source, found.source, found.cuts,
                    found.suggestions.iter().map(|s| (s.source, s.score)).collect::<Vec<_>>(),
                    found.matched, moved.len(), &moved[..moved.len().min(14)]);
                let edges: Vec<usize> =
                    [vec![0], found.cuts.clone(), vec![marked.beats.len()]].concat();
                for part in edges.windows(2).filter(|_| !found.cuts.is_empty()) {
                    let part = Marked { source: "manual".into(), ..marked.part(part[0], part[1]) };
                    println!("      part of {}: {:?}", part.beats.len(), match_section(&part, &sources).source);
                }
            }
        }
    }
}
