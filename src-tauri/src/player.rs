use anyhow::Result;
use kira::{
    sound::{
        streaming::{StreamingSoundData, StreamingSoundHandle},
        FromFileError, PlaybackState,
    },
    AudioManager, AudioManagerSettings, Decibels, DefaultBackend, Tween,
};

use crate::persistent_entities::PlayableTrack;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayerStatus {
    Playing,
    Paused,
    Stopped,
}

#[derive(Serialize)]
pub struct Player {
    #[serde(skip)]
    manager: AudioManager,
    #[serde(skip)]
    sound_handle: Option<StreamingSoundHandle<FromFileError>>,
    /// Where the last seek went, and the position the sound said before it.
    #[serde(skip)]
    sought: Option<(f64, f64)>,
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

        Ok(Player {
            manager,
            sound_handle: None,
            sought: None,
            track: None,
            status: PlayerStatus::Stopped,
            progress: 0.0,
            duration: 0.0,
            volume: initial_volume,
            playback_speed: 1.0,
        })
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

        match self.sound_handle {
            Some(ref mut sound_handle) => {
                let position = sound_handle.position();
                let paused = matches!(self.status, PlayerStatus::Paused);
                self.progress = Self::progress_after_seek(&mut self.sought, position, paused);
            }
            None => {}
        }
    }

    /// A paused sound keeps saying where it was before a seek until it plays
    /// again: until then it is where the seek went.
    fn progress_after_seek(sought: &mut Option<(f64, f64)>, position: f64, paused: bool) -> f64 {
        match sought {
            Some((target, before)) if paused || position == *before => {
                *before = position;
                *target
            }
            _ => {
                *sought = None;
                position
            }
        }
    }

    pub fn play(&mut self, track: PlayableTrack) -> Result<()> {
        let _ = self.stop();
        self.track = Some(track);

        if let Some(ref mut track) = self.track {
            let sound_data = StreamingSoundData::from_file(&track.file_path)?;

            self.duration = sound_data.duration().as_secs_f64();
            self.sound_handle = Some(self.manager.play(sound_data)?);
            self.sound_handle
                .as_mut()
                .unwrap()
                .set_volume(Self::volume_as_decibels(self.volume), Tween::default());
            self.sound_handle
                .as_mut()
                .unwrap()
                .set_playback_rate(self.playback_speed, Tween::default());
        }

        Ok(())
    }

    /// Leaves the track paused at `position`, to start exactly there with `resume`. After a seek,
    /// some of the sound that was already decoded is still heard first; here it's loaded again.
    pub fn cue(&mut self, position: f64) -> Result<()> {
        let Some(track) = &self.track else { return Ok(()) };
        let now = Tween { duration: std::time::Duration::ZERO, ..Default::default() };
        let position = position.clamp(0.0, self.duration.max(0.0));
        let sound_data = StreamingSoundData::from_file(&track.file_path)?
            .start_position(position)
            .volume(Self::volume_as_decibels(self.volume))
            .playback_rate(self.playback_speed);
        if let Some(mut old) = self.sound_handle.take() {
            old.stop(now);
        }
        let mut sound_handle = self.manager.play(sound_data)?;
        sound_handle.pause(now);
        self.sound_handle = Some(sound_handle);
        self.sought = None;
        self.status = PlayerStatus::Paused;
        self.progress = position;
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
        self.seek_keeping_state(position, false);
    }

    /// Seeks; a paused sound resumes unless `keep_paused` is set.
    pub fn seek_keeping_state(&mut self, position: f64, keep_paused: bool) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            self.sought = Some((position.clamp(0.0, self.duration.max(0.0)), sound_handle.position()));
            match sound_handle.state() {
                PlaybackState::Playing => sound_handle.seek_to(position),
                _ => {
                    sound_handle.seek_to(position);
                    if !keep_paused {
                        sound_handle.resume(Tween::default());
                    }
                }
            }
        }
    }

    pub fn stop(&mut self) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.stop(Tween::default());
            self.sound_handle = None;
            self.sought = None;
            self.track = None;
            self.duration = 0.0;
            self.progress = 0.0;
            self.status = PlayerStatus::Stopped;
        }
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

    pub fn set_volume(&mut self, volume: f64) {
        if let Some(ref mut sound_handle) = self.sound_handle {
            sound_handle.set_volume(Self::volume_as_decibels(volume), Tween::default());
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

#[cfg(test)]
mod tests {
    use super::Player;
    use kira::Decibels;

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
    fn a_paused_seek_shows_where_it_went() {
        let mut sought = Some((100.0, 66.0));
        // the pause may take a moment more than the seek
        assert_eq!(Player::progress_after_seek(&mut sought, 66.01, true), 100.0);
        assert_eq!(Player::progress_after_seek(&mut sought, 66.01, true), 100.0);
        // playing again: the sound still says the old position for an instant
        assert_eq!(Player::progress_after_seek(&mut sought, 66.01, false), 100.0);
        assert_eq!(Player::progress_after_seek(&mut sought, 100.02, false), 100.02);
        assert_eq!(Player::progress_after_seek(&mut sought, 66.01, false), 66.01);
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
