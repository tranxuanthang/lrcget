//! Streaming audio decoder for Kira with an extended codec registry.
//!
//! Kira's built-in `StreamingSoundData::from_file` only uses Symphonia's default
//! codecs, and Symphonia 0.5 has no Opus decoder. This module mirrors Kira's
//! Symphonia decoder but registers libopus (via `symphonia-adapter-libopus`)
//! alongside the default codecs, so `.opus` files (and Opus in Ogg/MKV) play.

use std::{fs::File, path::Path, sync::OnceLock};

use kira::{
    sound::{
        streaming::{Decoder as KiraDecoder, StreamingSoundData},
        FromFileError,
    },
    Frame,
};
use symphonia::core::{
    audio::{AudioBuffer, AudioBufferRef, Signal},
    codecs::{CodecRegistry, Decoder},
    conv::{FromSample, IntoSample},
    formats::{FormatReader, SeekMode, SeekTo},
    io::MediaSourceStream,
    probe::Hint,
    sample::Sample,
};
use symphonia_adapter_libopus::OpusDecoder;

/// Symphonia's default codecs plus libopus.
fn codec_registry() -> &'static CodecRegistry {
    static REGISTRY: OnceLock<CodecRegistry> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        let mut registry = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut registry);
        registry.register_all::<OpusDecoder>();
        registry
    })
}

/// Open an audio file for streaming playback with Kira.
pub fn streaming_sound_from_file(
    path: impl AsRef<Path>,
) -> Result<StreamingSoundData<FromFileError>, FromFileError> {
    Ok(StreamingSoundData::from_decoder(SymphoniaDecoder::new(
        path.as_ref(),
    )?))
}

struct SymphoniaDecoder {
    format_reader: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    sample_rate: u32,
    num_frames: usize,
    track_id: u32,
}

impl SymphoniaDecoder {
    fn new(path: &Path) -> Result<Self, FromFileError> {
        let file = File::open(path)?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());

        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(ext);
        }

        let format_reader = symphonia::default::get_probe()
            .format(&hint, mss, &Default::default(), &Default::default())?
            .format;
        let track = format_reader
            .default_track()
            .ok_or(FromFileError::NoDefaultTrack)?;
        let sample_rate = track
            .codec_params
            .sample_rate
            .ok_or(FromFileError::UnknownSampleRate)?;
        let num_frames = track
            .codec_params
            .n_frames
            .ok_or(FromFileError::UnknownDuration)?
            .try_into()
            .expect("could not convert u64 into usize");
        let decoder = codec_registry().make(&track.codec_params, &Default::default())?;
        let track_id = track.id;

        Ok(Self {
            format_reader,
            decoder,
            sample_rate,
            num_frames,
            track_id,
        })
    }
}

impl KiraDecoder for SymphoniaDecoder {
    type Error = FromFileError;

    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn num_frames(&self) -> usize {
        self.num_frames
    }

    fn decode(&mut self) -> Result<Vec<Frame>, Self::Error> {
        let packet = loop {
            let packet = self.format_reader.next_packet()?;
            if packet.track_id() == self.track_id {
                break packet;
            }
        };
        let buffer = self.decoder.decode(&packet)?;
        frames_from_buffer_ref(&buffer)
    }

    fn seek(&mut self, index: usize) -> Result<usize, Self::Error> {
        let seeked_to = self.format_reader.seek(
            SeekMode::Accurate,
            SeekTo::TimeStamp {
                ts: index.try_into().expect("could not convert usize into u64"),
                track_id: self.track_id,
            },
        )?;
        // Stateful decoders (such as Opus) must be reset after a discontinuity.
        self.decoder.reset();
        Ok(seeked_to
            .actual_ts
            .try_into()
            .expect("could not convert u64 into usize"))
    }
}

fn frames_from_buffer_ref(buffer: &AudioBufferRef) -> Result<Vec<Frame>, FromFileError> {
    match buffer {
        AudioBufferRef::U8(b) => frames_from_buffer(b),
        AudioBufferRef::U16(b) => frames_from_buffer(b),
        AudioBufferRef::U24(b) => frames_from_buffer(b),
        AudioBufferRef::U32(b) => frames_from_buffer(b),
        AudioBufferRef::S8(b) => frames_from_buffer(b),
        AudioBufferRef::S16(b) => frames_from_buffer(b),
        AudioBufferRef::S24(b) => frames_from_buffer(b),
        AudioBufferRef::S32(b) => frames_from_buffer(b),
        AudioBufferRef::F32(b) => frames_from_buffer(b),
        AudioBufferRef::F64(b) => frames_from_buffer(b),
    }
}

fn frames_from_buffer<S: Sample>(buffer: &AudioBuffer<S>) -> Result<Vec<Frame>, FromFileError>
where
    f32: FromSample<S>,
{
    match buffer.spec().channels.count() {
        1 => Ok(buffer
            .chan(0)
            .iter()
            .map(|s| Frame::from_mono((*s).into_sample()))
            .collect()),
        2 => Ok(buffer
            .chan(0)
            .iter()
            .zip(buffer.chan(1).iter())
            .map(|(l, r)| Frame::new((*l).into_sample(), (*r).into_sample()))
            .collect()),
        _ => Err(FromFileError::UnsupportedChannelConfiguration),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use symphonia::core::codecs::CODEC_TYPE_OPUS;

    #[test]
    fn registry_includes_opus_and_defaults() {
        let registry = codec_registry();
        assert!(registry.get_codec(CODEC_TYPE_OPUS).is_some());
        assert!(registry
            .get_codec(symphonia::core::codecs::CODEC_TYPE_FLAC)
            .is_some());
        assert!(registry
            .get_codec(symphonia::core::codecs::CODEC_TYPE_MP3)
            .is_some());
    }

    /// Decodes a real Opus file end to end when LRCGET_TEST_OPUS points at one.
    #[test]
    fn decodes_opus_file_from_env() {
        let Ok(path) = std::env::var("LRCGET_TEST_OPUS") else {
            return;
        };
        let mut decoder = SymphoniaDecoder::new(Path::new(&path)).expect("open opus file");
        assert_eq!(decoder.sample_rate(), 48_000);
        assert!(decoder.num_frames() > 0);

        let mut peak = 0.0f32;
        let mut decoded = 0usize;
        while decoded < 48_000 * 60 {
            let frames = decoder.decode().expect("decode packet");
            decoded += frames.len();
            for f in &frames {
                peak = peak.max(f.left.abs()).max(f.right.abs());
            }
        }
        assert!(peak > 0.01, "decoded audio is silent (peak {peak})");

        let target = 48_000 * 120;
        let seeked = decoder.seek(target).expect("seek");
        assert!(seeked <= target && target - seeked < 48_000, "seeked to {seeked}");
        assert!(!decoder.decode().expect("decode after seek").is_empty());
    }
}
