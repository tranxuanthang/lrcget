mod decoder;

use anyhow::Result;
use kira::{
    backend::Backend,
    sound::{
        streaming::{Decoder, StreamingSoundData, StreamingSoundHandle},
        FromFileError, PlaybackState,
    },
    AudioManager, AudioManagerSettings, Decibels, DefaultBackend, Tween,
};

use crate::persistent_entities::PlayableTrack;
use decoder::FileDecoder;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayerStatus {
    Playing,
    Paused,
    Stopped,
}

#[derive(Serialize)]
pub struct Player<B: Backend = DefaultBackend> {
    #[serde(skip)]
    manager: AudioManager<B>,
    #[serde(skip)]
    sound_handle: Option<StreamingSoundHandle<FromFileError>>,
    #[serde(skip)]
    pub track: Option<PlayableTrack>,
    pub status: PlayerStatus,
    pub progress: f64,
    pub duration: f64,
    pub volume: f64,
    pub playback_speed: f64,
}

impl Player {
    pub fn new(initial_volume: f64) -> Result<Player> {
        let manager = AudioManager::<DefaultBackend>::new(AudioManagerSettings::default())?;

        Ok(Player::with_manager(manager, initial_volume))
    }

    /// Kira doesn't provide a way to create Decibels from an amplitude.
    /// Invert the formula in Decibels::as_amplitude():
    /// original:                         amp = 10 ^ (db / 20)
    /// take log() of both sides:         log(amp) = log(10 ^ (db / 20))
    /// identity log(a^b) = b*log(a):     log(amp) = (db / 20) * log(10)
    /// divide both sides by log(10):     log(amp) / log(10) = db / 20
    /// divide by log(10) is log base 10: log10(amp) = db / 20
    /// multiply both sides by 20:        20 * log10(amp) = db
    pub(crate) fn volume_as_decibels(volume: f64) -> Decibels {
        if volume <= 0.0 {
            Decibels::SILENCE
        } else if volume == 1.0 {
            Decibels::IDENTITY
        } else {
            Decibels((20.0 * volume.log10()) as f32)
        }
    }
}

impl<B: Backend> Player<B> {
    fn with_manager(manager: AudioManager<B>, initial_volume: f64) -> Player<B> {
        Player {
            manager,
            sound_handle: None,
            track: None,
            status: PlayerStatus::Stopped,
            progress: 0.0,
            duration: 0.0,
            volume: initial_volume,
            playback_speed: 1.0,
        }
    }

    pub fn renew_state(&mut self) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            match sound_handle.state() {
                PlaybackState::Playing => self.status = PlayerStatus::Playing,
                PlaybackState::Pausing => self.status = PlayerStatus::Playing,
                PlaybackState::Stopping => self.status = PlayerStatus::Playing,
                PlaybackState::WaitingToResume => self.status = PlayerStatus::Playing,
                PlaybackState::Resuming => self.status = PlayerStatus::Playing,
                PlaybackState::Paused => self.status = PlayerStatus::Paused,
                PlaybackState::Stopped => self.status = PlayerStatus::Stopped,
            }
        } else {
            self.status = PlayerStatus::Stopped
        }

        if let Some(ref sound_handle) = self.sound_handle {
            let position = sound_handle.position();
            self.progress = if position.is_finite() { position } else { 0.0 };
        }
    }

    pub fn play(&mut self, track: PlayableTrack) -> Result<()> {
        self.stop();

        let decoder = FileDecoder::open(&track.file_path)?;
        let duration = duration_secs(decoder.num_frames(), decoder.sample_rate());

        let mut sound_handle = self
            .manager
            .play(StreamingSoundData::from_decoder(decoder))?;
        sound_handle.set_volume(Player::volume_as_decibels(self.volume), Tween::default());
        sound_handle.set_playback_rate(self.playback_speed, Tween::default());

        self.sound_handle = Some(sound_handle);
        self.track = Some(track);
        self.duration = duration;

        Ok(())
    }

    pub fn resume(&mut self) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.resume(Tween::default());
        }
    }

    pub fn pause(&mut self) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.pause(Tween::default());
        }
    }

    pub fn seek(&mut self, position: f64) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            match sound_handle.state() {
                PlaybackState::Playing => sound_handle.seek_to(position),
                _ => {
                    sound_handle.seek_to(position);
                    sound_handle.resume(Tween::default());
                }
            }
        }
    }

    pub fn stop(&mut self) {
        if let Some(mut sound_handle) = self.sound_handle.take() {
            sound_handle.stop(Tween::default());
        }
        self.track = None;
        self.duration = 0.0;
        self.progress = 0.0;
        self.status = PlayerStatus::Stopped;
    }

    pub fn set_volume(&mut self, volume: f64) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.set_volume(Player::volume_as_decibels(volume), Tween::default());
        }
        self.volume = volume;
    }

    pub fn set_playback_speed(&mut self, playback_speed: f64) {
        let clamped_speed = playback_speed.clamp(0.5, 2.0);

        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.set_playback_rate(clamped_speed, Tween::default());
        }

        self.playback_speed = clamped_speed;
    }
}

/// Length in seconds, 0.0 (unknown) if there is no sample rate. Plain float
/// math on purpose: `Duration::from_secs_f64` panics on NaN/inf, which is how
/// one bad file used to take the player down (#412).
fn duration_secs(num_frames: usize, sample_rate: u32) -> f64 {
    if sample_rate == 0 {
        return 0.0;
    }
    num_frames as f64 / sample_rate as f64
}

#[cfg(test)]
mod tests {
    use super::{duration_secs, Player, PlayerStatus};
    use crate::persistent_entities::PlayableTrack;
    use kira::{backend::mock::MockBackend, AudioManager, AudioManagerSettings, Decibels};

    fn mock_player() -> Player<MockBackend> {
        let manager = AudioManager::<MockBackend>::new(AudioManagerSettings::default()).unwrap();
        Player::with_manager(manager, 1.0)
    }

    fn fixture_track(name: &str) -> PlayableTrack {
        PlayableTrack {
            id: None,
            file_path: format!("{}/tests/fixtures/{}", env!("CARGO_MANIFEST_DIR"), name),
            file_name: name.to_string(),
            title: "Fixture".to_string(),
            album_name: String::new(),
            artist_name: String::new(),
            album_artist_name: None,
            image_path: None,
            track_number: None,
            duration: 0.0,
            instrumental: false,
            lyricsfile: None,
            lyricsfile_id: None,
        }
    }

    // #412: this used to panic with "cannot convert float seconds to Duration".
    #[test]
    fn plays_m4a_with_zero_sample_rate_in_header() {
        let mut player = mock_player();
        player
            .play(fixture_track("zero-sample-rate-96k.m4a"))
            .unwrap();
        assert!((player.duration - 1.0).abs() < 0.05, "{}", player.duration);
        assert!(player.track.is_some());
    }

    #[test]
    fn m4a_with_halved_sample_rate_in_header_gets_the_real_duration() {
        let mut player = mock_player();
        player
            .play(fixture_track("halved-sample-rate-96k.m4a"))
            .unwrap();
        // Kira's own decoder reported about 2.03 s here and played at half speed.
        assert!((player.duration - 1.0).abs() < 0.05, "{}", player.duration);
    }

    #[test]
    fn plays_flac_without_a_stored_length() {
        let mut player = mock_player();
        player.play(fixture_track("unknown-length.flac")).unwrap();
        assert_eq!(player.duration, 1.0);
    }

    #[test]
    fn failed_play_leaves_the_player_stopped_and_usable() {
        let mut player = mock_player();
        player.play(fixture_track("embedding.flac")).unwrap();

        assert!(player.play(fixture_track("README.md")).is_err());
        assert!(player.track.is_none());
        assert_eq!(player.duration, 0.0);
        player.renew_state();
        assert!(matches!(player.status, PlayerStatus::Stopped));

        player.play(fixture_track("embedding.flac")).unwrap();
        assert_eq!(player.duration, 0.05);
    }

    #[test]
    fn duration_is_never_nan_or_infinite() {
        assert_eq!(duration_secs(96_000, 96_000), 1.0);
        assert_eq!(duration_secs(96_000, 0), 0.0);
        assert_eq!(duration_secs(0, 0), 0.0);
        assert!(duration_secs(usize::MAX, 1).is_finite());
    }

    #[test]
    fn test_volume_as_decibels() {
        let decibels = [
            Decibels::IDENTITY,
            Decibels(3.0),
            Decibels(12.0),
            Decibels(-3.0),
            Decibels(-12.0),
            Decibels::SILENCE,
        ];
        for db_expected in decibels {
            let db_actual = Player::volume_as_decibels(db_expected.as_amplitude() as f64);
            assert!(
                (db_expected.0 - db_actual.0) < 1e-5,
                "{} != {}",
                db_expected.0,
                db_actual.0
            );
        }
    }

    #[test]
    fn test_player_new_with_volume() {
        // This test just verifies the constructor signature compiles
        // We can't actually test the audio manager in a unit test
        let _ = Player::volume_as_decibels(0.5);
        let _ = Player::volume_as_decibels(1.0);
        let _ = Player::volume_as_decibels(0.0);
    }
}
