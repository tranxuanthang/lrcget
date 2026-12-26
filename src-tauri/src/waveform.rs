//! The colored waveform of the light-cue editor: how loud the audio is every
//! 10 ms, and how much of it is bass, voices and melody, and cymbals.

use std::path::Path;

use serde::Serialize;

use crate::decoder;

const PER_SECOND: usize = 100;
/// Hz between the bass and the voices, and between those and the cymbals.
const LOW: f64 = 400.0;
const HIGH: f64 = 5000.0;
const WHOLE_SONG_MS: i64 = 4 * 60 * 60 * 1000;

#[derive(Debug, Serialize)]
pub struct Waveform {
    pub per_second: usize,
    /// The highest sample of each point, 0-255 of the loudest one.
    pub peaks: Vec<u8>,
    /// Low, mid and high of each point, one after the other, 0-999.
    pub bands: Vec<u16>,
}

pub fn read(path: &Path) -> Result<Waveform, String> {
    let audio = decoder::decode_slice(path, 0, WHOLE_SONG_MS)
        .map_err(|err| format!("Failed to decode {}: {err}", path.display()))?;
    Ok(measure(&audio.samples, audio.sample_rate))
}

fn measure(samples: &[f32], sample_rate: u32) -> Waveform {
    let sr = sample_rate as f64;
    let count = (samples.len() as f64 / sr * PER_SECOND as f64) as usize;
    // from the time and not a fixed step, or the error adds up along the song
    let point = |i: usize| {
        let at = |i: usize| ((i as f64 * sr / PER_SECOND as f64) as usize).min(samples.len());
        &samples[at(i)..at(i + 1)]
    };
    let peaks: Vec<f32> =
        (0..count).map(|i| point(i).iter().fold(0.0f32, |top, x| top.max(x.abs()))).collect();

    let filters = [
        vec![Biquad::lowpass(LOW, sr); 2],
        vec![Biquad::highpass(LOW, sr), Biquad::highpass(LOW, sr), Biquad::lowpass(HIGH, sr), Biquad::lowpass(HIGH, sr)],
        vec![Biquad::highpass(HIGH, sr); 2],
    ];
    let levels: Vec<Vec<f64>> = std::thread::scope(|scope| {
        let threads: Vec<_> = filters
            .into_iter()
            .map(|mut chain| {
                scope.spawn(move || {
                    (0..count)
                        .map(|i| {
                            let part = point(i);
                            let mut energy = 0.0;
                            for sample in part {
                                let mut y = *sample as f64;
                                for filter in chain.iter_mut() {
                                    y = filter.run(y);
                                }
                                energy += y * y;
                            }
                            (energy / part.len().max(1) as f64).sqrt()
                        })
                        .collect()
                })
            })
            .collect();
        threads.into_iter().map(|thread| thread.join().unwrap_or_else(|_| vec![0.0; count])).collect()
    });

    let loudest = peaks.iter().cloned().fold(0.0, f32::max).max(1e-6);
    let most = levels.iter().flatten().cloned().fold(0.0, f64::max).max(1e-9);
    Waveform {
        per_second: PER_SECOND,
        peaks: peaks.iter().map(|peak| (peak / loudest * 255.0).round() as u8).collect(),
        bands: (0..count)
            .flat_map(|i| levels.iter().map(move |band| (band[i] / most * 999.0).round() as u16))
            .collect(),
    }
}

/// Second-order Butterworth filter.
#[derive(Clone)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    /// `side`: the sign of the cosine, which is all that tells low from high.
    fn new(hz: f64, sr: f64, side: f64) -> Self {
        let w = std::f64::consts::TAU * hz.min(sr * 0.45) / sr;
        let (alpha, cos) = (w.sin() * std::f64::consts::FRAC_1_SQRT_2, w.cos());
        let a0 = 1.0 + alpha;
        let edge = (1.0 - side * cos) / 2.0 / a0;
        Biquad {
            b: [edge, 2.0 * side * edge, edge],
            a: [-2.0 * cos / a0, (1.0 - alpha) / a0],
            z: [0.0; 2],
        }
    }

    fn lowpass(hz: f64, sr: f64) -> Self {
        Self::new(hz, sr, 1.0)
    }

    fn highpass(hz: f64, sr: f64) -> Self {
        Self::new(hz, sr, -1.0)
    }

    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_bass_voices_and_cymbals_apart() {
        let sr = 44_100;
        // a second of each, then a quiet one
        let samples: Vec<f32> = (0..sr * 4)
            .map(|i| {
                let (hz, gain) = [(80.0, 0.5), (1200.0, 0.5), (9000.0, 0.5), (80.0, 0.05)][i / sr];
                ((i as f64 / sr as f64 * hz * std::f64::consts::TAU).sin() * gain) as f32
            })
            .collect();
        let wave = measure(&samples, sr as u32);
        assert_eq!((wave.peaks.len(), wave.bands.len()), (400, 1200));
        for band in 0..3 {
            let at = &wave.bands[(band * 100 + 50) * 3..][..3];
            for other in 0..3 {
                assert!(if other == band { at[other] > 800 } else { at[other] < 120 }, "{band}: {at:?}");
            }
        }
        assert!(wave.peaks[50] > 250 && (20..=30).contains(&wave.peaks[350]), "{:?}", wave.peaks[350]);
    }

    #[test]
    fn silence_and_nothing_at_all() {
        assert_eq!(measure(&[], 44_100).peaks.len(), 0);
        let wave = measure(&vec![0.0; 44_100], 44_100);
        assert!(wave.peaks.iter().all(|p| *p == 0) && wave.bands.iter().all(|b| *b == 0));
    }
}
