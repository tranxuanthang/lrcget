import { ref, onMounted, onUnmounted } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useToast } from 'vue-toastification'

const playingTrack = ref(null)
const status = ref('stopped')
const duration = ref(null)
const progress = ref(null)
const volume = ref(1.0)
const playbackSpeed = ref(1.0)

listen('player-state', async event => {
  duration.value = event.payload.duration
  progress.value = event.payload.progress
  status.value = event.payload.status
  volume.value = event.payload.volume
  playbackSpeed.value = event.payload.playback_speed ?? 1.0
})

listen('reload-track-id', async event => {
  const payload = event.payload
  if (playingTrack.value && playingTrack.value.id === payload) {
    playingTrack.value = await invoke('get_track', { trackId: playingTrack.value.id })
  }
})

export function usePlayer() {
  const toast = useToast()

  const playTrack = track => {
    playingTrack.value = track
    const showError = error => toast.error(`Failed to play track: ${error}`)

    // Determine if this is a database track or a file-based track
    if (track.id !== undefined && track.id !== null) {
      // Database track - use track_id
      invoke('play_track', {
        trackId: track.id,
        filePath: null,
        title: track.title,
        albumName: track.album_name,
        artistName: track.artist_name,
        albumArtistName: track.album_artist_name,
        duration: track.duration,
      }).catch(showError)
    } else if (track.file_path) {
      // File-based track (from file picker) - use file_path with metadata
      invoke('play_track', {
        trackId: null,
        filePath: track.file_path,
        title: track.title,
        albumName: track.album_name,
        artistName: track.artist_name,
        albumArtistName: track.album_artist_name,
        duration: track.duration,
      }).catch(showError)
    }
  }

  const pause = () => {
    if (!playingTrack.value) {
      return
    }

    invoke('pause_track')
  }

  const resume = () => {
    if (!playingTrack.value) {
      return
    }

    invoke('resume_track')
  }

  const seek = position => {
    if (!playingTrack.value) {
      return
    }

    if (status.value === 'stopped') {
      invoke('play_track', { trackId: playingTrack.value.id })
    }

    invoke('seek_track', { position })
  }

  const stop = () => {
    if (!playingTrack.value) {
      return
    }

    invoke('stop_track')
  }

  const setVolume = volume => {
    invoke('set_volume', { volume })
  }

  const setPlaybackSpeed = playbackSpeedValue => {
    invoke('set_playback_speed', { playbackSpeed: playbackSpeedValue })
  }

  return {
    playingTrack,
    status,
    duration,
    progress,
    volume,
    playbackSpeed,
    playTrack,
    pause,
    resume,
    stop,
    seek,
    setVolume,
    setPlaybackSpeed,
  }
}
