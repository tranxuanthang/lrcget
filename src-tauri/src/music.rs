//! The music without the voice: Demucs' drums, bass and other played or read
//! together, so no file with all three has to be kept. Its path isn't a file:
//! `music.stems` in the folder where the three are.

use std::path::{Path, PathBuf};

use kira::{
    sound::{
        streaming::{Decoder, StreamingSoundData},
        FromFileError,
    },
    Frame,
};
use symphonia::core::{
    audio::SampleBuffer,
    codecs,
    formats::{FormatOptions, FormatReader, SeekMode, SeekTo},
    io::MediaSourceStream,
    meta::MetadataOptions,
    probe::Hint,
};

use crate::vocal_stem::stem_in;

pub const MUSIC: &str = "music.stems";
const PARTS: [&str; 3] = ["drums", "bass", "other"];

/// The path that means the three together, if they are all in the folder.
pub fn path_in(folder: &Path) -> Option<PathBuf> {
    PARTS.iter().all(|name| stem_in(folder, name).is_some()).then(|| folder.join(MUSIC))
}

/// The files of such a path. None: it's any other file.
pub fn parts(path: &Path) -> Option<Vec<PathBuf>> {
    if path.file_name()?.to_str()? != MUSIC {
        return None;
    }
    let folder = path.parent()?;
    PARTS.iter().map(|name| stem_in(folder, name)).collect()
}

/// What the player needs of any file, or of the three stems.
pub fn open(path: &str) -> Result<StreamingSoundData<FromFileError>, FromFileError> {
    match parts(Path::new(path)) {
        Some(files) => Ok(StreamingSoundData::from_decoder(Together::new(&files)?)),
        None => StreamingSoundData::from_file(path),
    }
}

struct Part {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn codecs::Decoder>,
    track: u32,
    rate: u32,
    frames: usize,
    /// Decoded and not played yet: the files' packets needn't be as long.
    ready: Vec<Frame>,
}

impl Part {
    fn new(path: &Path) -> Result<Part, FromFileError> {
        let file = std::fs::File::open(path)?;
        let mut hint = Hint::new();
        if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(extension);
        }
        let format = symphonia::default::get_probe()
            .format(
                &hint,
                MediaSourceStream::new(Box::new(file), Default::default()),
                &FormatOptions::default(),
                &MetadataOptions::default(),
            )?
            .format;
        let track = format.default_track().ok_or(FromFileError::NoDefaultTrack)?;
        let params = &track.codec_params;
        Ok(Part {
            decoder: symphonia::default::get_codecs().make(params, &Default::default())?,
            track: track.id,
            rate: params.sample_rate.ok_or(FromFileError::UnknownSampleRate)?,
            frames: params.n_frames.ok_or(FromFileError::UnknownDuration)? as usize,
            ready: Vec::new(),
            format,
        })
    }

    /// Decodes until there is something to play.
    fn fill(&mut self) -> Result<(), FromFileError> {
        while self.ready.is_empty() {
            let packet = self.format.next_packet()?;
            if packet.track_id() != self.track {
                continue;
            }
            let audio = self.decoder.decode(&packet)?;
            let channels = audio.spec().channels.count();
            let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, *audio.spec());
            samples.copy_interleaved_ref(audio);
            self.ready = match channels {
                1 => samples.samples().iter().map(|x| Frame::from_mono(*x)).collect(),
                2 => samples.samples().chunks_exact(2).map(|x| Frame::new(x[0], x[1])).collect(),
                _ => return Err(FromFileError::UnsupportedChannelConfiguration),
            };
        }
        Ok(())
    }

    fn seek(&mut self, index: usize) -> Result<(), FromFileError> {
        self.ready.clear();
        let to = SeekTo::TimeStamp { ts: index as u64, track_id: self.track };
        let from = self.format.seek(SeekMode::Accurate, to)?.actual_ts as usize;
        self.decoder.reset();
        // a file may only be able to go to a packet before it
        let mut early = index.saturating_sub(from);
        while early > 0 {
            self.fill()?;
            let skipped = early.min(self.ready.len());
            self.ready.drain(..skipped);
            early -= skipped;
        }
        Ok(())
    }
}

struct Together(Vec<Part>);

impl Together {
    fn new(files: &[PathBuf]) -> Result<Together, FromFileError> {
        let parts = files.iter().map(|path| Part::new(path)).collect::<Result<Vec<_>, _>>()?;
        if parts.is_empty() || parts.iter().any(|part| part.rate != parts[0].rate) {
            return Err(FromFileError::UnknownSampleRate);
        }
        Ok(Together(parts))
    }
}

impl Decoder for Together {
    type Error = FromFileError;

    fn sample_rate(&self) -> u32 {
        self.0[0].rate
    }

    fn num_frames(&self) -> usize {
        self.0.iter().map(|part| part.frames).min().unwrap_or(0)
    }

    fn decode(&mut self) -> Result<Vec<Frame>, FromFileError> {
        for part in &mut self.0 {
            part.fill()?;
        }
        let count = self.0.iter().map(|part| part.ready.len()).min().unwrap_or(0);
        let mut sum = vec![Frame::ZERO; count];
        for part in &mut self.0 {
            for (total, frame) in sum.iter_mut().zip(part.ready.drain(..count)) {
                *total += frame;
            }
        }
        Ok(sum)
    }

    fn seek(&mut self, index: usize) -> Result<usize, FromFileError> {
        for part in &mut self.0 {
            part.seek(index)?;
        }
        Ok(index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 8000;

    /// Each sample says its own number: 1/32768 each step, times `times`.
    fn write(path: &Path, times: i16, count: i16) {
        let data: Vec<u8> = (0..count).flat_map(|i| [i * times, -i * times]).flat_map(i16::to_le_bytes).collect();
        let mut wav = b"RIFF".to_vec();
        wav.extend((36 + data.len() as u32).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(RATE.to_le_bytes());
        wav.extend((RATE * 4).to_le_bytes());
        wav.extend(4u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend((data.len() as u32).to_le_bytes());
        wav.extend(data);
        std::fs::write(path, wav).unwrap();
    }

    #[test]
    fn the_three_stems_are_heard_as_one_from_any_place() {
        let folder = std::env::temp_dir().join(format!("lrcget-music-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        write(&folder.join("drums.wav"), 1, 5000);
        write(&folder.join("bass.wav"), 2, 5000);
        assert_eq!(path_in(&folder), None);
        write(&folder.join("other.wav"), 3, 5000);
        let path = path_in(&folder).unwrap();
        assert_eq!(parts(&folder.join("drums.wav")), None);

        let mut music = Together::new(&parts(&path).unwrap()).unwrap();
        assert_eq!((music.sample_rate(), music.num_frames()), (RATE, 5000));
        let near = |frame: Frame, i: usize| {
            let wanted = 6.0 * i as f32 / 32768.0;
            (frame.left - wanted).abs() < 1e-4 && (frame.right + wanted).abs() < 1e-4
        };
        for from in [0, 3001, 17] {
            assert_eq!(music.seek(from).unwrap(), from);
            let mut heard = Vec::new();
            while heard.len() < 1500 {
                heard.extend(music.decode().unwrap());
            }
            assert!(heard.iter().enumerate().all(|(i, frame)| near(*frame, from + i)), "from {from}");
        }

        let read = crate::decoder::decode_slice(&path, 100, 200).unwrap();
        assert_eq!((read.samples.len(), read.sample_rate), (800, RATE));
        assert!(read.samples.iter().all(|x| x.abs() < 1e-4)); // left and right cancel out
        let _ = std::fs::remove_dir_all(&folder);
    }
}
