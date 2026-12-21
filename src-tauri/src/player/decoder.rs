//! Streaming decoder used by the player.
//!
//! This does the same job as Kira's built-in Symphonia decoder (what
//! `StreamingSoundData::from_file` uses), with two differences:
//!
//! - The sample rate is taken from the decoded audio, not from the container
//!   header. The header can be wrong: for AAC above 65535 Hz (88.2/96/192 kHz)
//!   the MP4 sample entry can't hold the rate, so FFmpeg 7.1 and older write 0
//!   there and FFmpeg 8 and later write 48000. With 0, Kira's `duration()` divides by
//!   zero and panics (#412). With 48000, a 96 kHz track plays at half speed.
//!   The AAC decoder reads the real rate from the stream's AudioSpecificConfig.
//! - If the container doesn't store the length (for example a FLAC whose
//!   STREAMINFO says 0 samples because it was encoded to a pipe), the packets
//!   are counted once instead of refusing to play the file.

use std::fs::File;
use std::path::Path;

use kira::{
    sound::{streaming::Decoder as KiraDecoder, FromFileError},
    Frame,
};
use symphonia::core::{
    audio::{AudioBuffer, AudioBufferRef, Signal},
    codecs::{Decoder, DecoderOptions},
    errors::Error as SymphoniaError,
    formats::{FormatOptions, FormatReader, SeekMode, SeekTo},
    io::MediaSourceStream,
    meta::MetadataOptions,
    probe::Hint,
};

pub struct FileDecoder {
    format_reader: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    sample_rate: u32,
    num_frames: usize,
    /// Frames decoded while finding the sample rate, handed out by the first
    /// `decode()` call.
    pending: Option<Vec<Frame>>,
}

impl FileDecoder {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, FromFileError> {
        let path = path.as_ref();
        let mut format_reader = open_format_reader(path)?;
        let track = format_reader
            .default_track()
            .ok_or(FromFileError::NoDefaultTrack)?;
        let track_id = track.id;
        let header_sample_rate = track.codec_params.sample_rate.filter(|rate| *rate > 0);
        let header_num_frames = track.codec_params.n_frames.filter(|frames| *frames > 0);
        let mut decoder = symphonia::default::get_codecs()
            .make(&track.codec_params, &DecoderOptions::default())?;

        let first = decode_first_frames(format_reader.as_mut(), decoder.as_mut(), track_id)?;
        let sample_rate = first
            .as_ref()
            .map(|(rate, _)| *rate)
            .or(header_sample_rate)
            .ok_or(FromFileError::UnknownSampleRate)?;

        let num_frames = match header_num_frames {
            Some(frames) => frames,
            None => count_frames(path, track_id)?,
        };
        let num_frames = usize::try_from(num_frames).map_err(|_| FromFileError::UnknownDuration)?;

        Ok(Self {
            format_reader,
            decoder,
            track_id,
            sample_rate,
            num_frames,
            pending: first.map(|(_, frames)| frames),
        })
    }
}

impl KiraDecoder for FileDecoder {
    type Error = FromFileError;

    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn num_frames(&self) -> usize {
        self.num_frames
    }

    fn decode(&mut self) -> Result<Vec<Frame>, Self::Error> {
        if let Some(frames) = self.pending.take() {
            return Ok(frames);
        }
        let packet = loop {
            let packet = self.format_reader.next_packet()?;
            if packet.track_id() == self.track_id {
                break packet;
            }
        };
        let buffer = self.decoder.decode(&packet)?;
        to_frames(&buffer)
    }

    fn seek(&mut self, index: usize) -> Result<usize, Self::Error> {
        self.pending = None;
        let seeked_to = self.format_reader.seek(
            SeekMode::Accurate,
            SeekTo::TimeStamp {
                ts: index as u64,
                track_id: self.track_id,
            },
        )?;
        // The decoder may hold state from before the seek.
        self.decoder.reset();
        usize::try_from(seeked_to.actual_ts).map_err(|_| FromFileError::UnknownDuration)
    }
}

fn open_format_reader(path: &Path) -> Result<Box<dyn FormatReader>, FromFileError> {
    let file = File::open(path)?;
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let probed = symphonia::default::get_probe().format(
        &Hint::default(),
        stream,
        &FormatOptions::default(),
        &MetadataOptions::default(),
    )?;
    Ok(probed.format)
}

/// Decodes packets until one gives audio, and returns its sample rate and
/// frames. Returns `None` if the file ends before any audio comes out.
fn decode_first_frames(
    format_reader: &mut dyn FormatReader,
    decoder: &mut dyn Decoder,
    track_id: u32,
) -> Result<Option<(u32, Vec<Frame>)>, FromFileError> {
    loop {
        let packet = match format_reader.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                return Ok(None)
            }
            Err(err) => return Err(err.into()),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let buffer = decoder.decode(&packet)?;
        let sample_rate = buffer.spec().rate;
        if buffer.frames() > 0 && sample_rate > 0 {
            return Ok(Some((sample_rate, to_frames(&buffer)?)));
        }
    }
}

/// Counts the frames of a track by reading its packets, for containers that
/// don't store the length.
fn count_frames(path: &Path, track_id: u32) -> Result<u64, FromFileError> {
    let mut format_reader = open_format_reader(path)?;
    let mut frames: u64 = 0;
    loop {
        match format_reader.next_packet() {
            Ok(packet) if packet.track_id() == track_id => frames += packet.dur(),
            Ok(_) => {}
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break
            }
            Err(err) => return Err(err.into()),
        }
    }
    if frames == 0 {
        return Err(FromFileError::UnknownDuration);
    }
    Ok(frames)
}

fn to_frames(buffer: &AudioBufferRef) -> Result<Vec<Frame>, FromFileError> {
    let mut samples = AudioBuffer::<f32>::new(buffer.capacity() as u64, *buffer.spec());
    buffer.convert(&mut samples);
    match samples.spec().channels.count() {
        1 => Ok(samples
            .chan(0)
            .iter()
            .copied()
            .map(Frame::from_mono)
            .collect()),
        2 => Ok(samples
            .chan(0)
            .iter()
            .zip(samples.chan(1))
            .map(|(left, right)| Frame::new(*left, *right))
            .collect()),
        _ => Err(FromFileError::UnsupportedChannelConfiguration),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        format!("{}/tests/fixtures/{}", env!("CARGO_MANIFEST_DIR"), name)
    }

    fn decode_all(decoder: &mut FileDecoder) -> usize {
        let mut frames = 0;
        while let Ok(chunk) = decoder.decode() {
            frames += chunk.len();
        }
        frames
    }

    #[test]
    fn zero_sample_rate_in_mp4_header_uses_the_stream_rate() {
        let mut decoder = FileDecoder::open(fixture("zero-sample-rate-96k.m4a")).unwrap();
        assert_eq!(decoder.sample_rate(), 96_000);
        // 1 s of audio, plus the AAC priming/padding ffmpeg keeps in mdhd.
        assert!((96_000..=99_000).contains(&decoder.num_frames()));
        assert!(decode_all(&mut decoder) >= 96_000);
    }

    #[test]
    fn halved_sample_rate_in_mp4_header_uses_the_stream_rate() {
        let decoder = FileDecoder::open(fixture("halved-sample-rate-96k.m4a")).unwrap();
        assert_eq!(decoder.sample_rate(), 96_000);
        assert!((96_000..=99_000).contains(&decoder.num_frames()));
    }

    #[test]
    fn missing_length_is_counted() {
        let mut decoder = FileDecoder::open(fixture("unknown-length.flac")).unwrap();
        assert_eq!(decoder.sample_rate(), 8_000);
        assert_eq!(decoder.num_frames(), 8_000);
        assert_eq!(decode_all(&mut decoder), 8_000);
    }

    #[test]
    fn normal_files_are_unchanged() {
        let flac = FileDecoder::open(fixture("embedding.flac")).unwrap();
        assert_eq!(flac.sample_rate(), 8_000);
        assert_eq!(flac.num_frames(), 400);

        let mp3 = FileDecoder::open(fixture("embedding.mp3")).unwrap();
        assert_eq!(mp3.sample_rate(), 8_000);
        assert!(mp3.num_frames() > 0);
    }

    #[test]
    fn seeking_drops_the_frames_decoded_while_opening() {
        let path = fixture("zero-sample-rate-96k.m4a");
        let total = decode_all(&mut FileDecoder::open(&path).unwrap());

        let mut decoder = FileDecoder::open(&path).unwrap();
        assert_eq!(decoder.seek(0).unwrap(), 0);
        assert_eq!(decode_all(&mut decoder), total);

        let mut decoder = FileDecoder::open(&path).unwrap();
        let _ = decoder.decode().unwrap();
        let _ = decoder.decode().unwrap();
        assert_eq!(decoder.seek(0).unwrap(), 0);
        assert_eq!(decode_all(&mut decoder), total);
    }

    #[test]
    fn not_audio_is_an_error_not_a_panic() {
        assert!(FileDecoder::open(fixture("README.md")).is_err());
        assert!(FileDecoder::open(fixture("does-not-exist.m4a")).is_err());
    }
}
