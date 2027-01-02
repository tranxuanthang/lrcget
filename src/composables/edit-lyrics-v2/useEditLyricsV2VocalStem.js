import { computed, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { areBest, confirmBest } from '@/utils/bestStems.js'

// What can be heard instead of the song, and the stem it is. 'instrumental' is the other
// three stems together: LRCGET plays and draws them as one file.
const MODES = { vocals: 'vocals', music: 'instrumental' }

export function buildPlaybackSource(audioSource, audioMode, stems) {
  const path = stems?.[MODES[audioMode]]
  if (!path) return audioSource
  return {
    type: 'file',
    file_path: path,
    title: audioSource?.title,
    album_name: audioSource?.album_name,
    artist_name: audioSource?.artist_name,
    album_artist_name: audioSource?.album_artist_name,
    duration: audioSource?.duration,
  }
}

export function useEditLyricsV2VocalStem({ audioSource, toast }) {
  const stems = ref({}) // name -> path
  const isSeparating = ref(false)
  const audioMode = ref('song')

  const canSeparateVocals = computed(() => Boolean(audioSource.value?.file_path))
  const hasVocalStem = computed(() => Boolean(stems.value.vocals))
  const hasMusicStem = computed(() => Boolean(stems.value.instrumental))
  const hasBestStems = computed(() => areBest(stems.value))
  const playbackSource = computed(() =>
    buildPlaybackSource(audioSource.value, audioMode.value, stems.value)
  )
  const spectrogramFilePath = computed(() => playbackSource.value?.file_path ?? null)

  const refreshVocalStem = async () => {
    const filePath = audioSource.value?.file_path
    try {
      stems.value = (filePath && (await invoke('get_cue_stems', { filePath }))) || {}
    } catch (error) {
      console.error(error)
      stems.value = {}
    }
    if (!stems.value[MODES[audioMode.value]]) audioMode.value = 'song'
  }

  const separateVocals = async ({ best = false } = {}) => {
    const filePath = audioSource.value?.file_path
    const done = best ? hasBestStems.value : hasVocalStem.value && hasMusicStem.value
    if (!filePath || isSeparating.value || done) {
      return
    }

    isSeparating.value = true
    const toastId = toast.info(
      best
        ? 'Generating the best quality stems… this takes a while. You can go AFK.'
        : 'Separating the stems… this can take several minutes.',
      { timeout: false }
    )

    try {
      const made = await invoke('separate_cue_stems', { filePath, best })
      // another song may be open by now
      if (audioSource.value?.file_path === filePath) stems.value = made || {}
      toast.success('Stems ready, for the light cues too')
    } catch (error) {
      console.error(error)
      toast.error(error?.toString?.() || 'Failed to separate the stems')
    } finally {
      if (toastId != null) {
        toast.dismiss(toastId)
      }
      isSeparating.value = false
    }
  }

  const separateBest = async () => {
    if (await confirmBest()) await separateVocals({ best: true })
  }

  const setAudioMode = mode => {
    if (mode !== 'song' && !stems.value[MODES[mode]]) {
      return
    }
    audioMode.value = mode
  }

  return {
    audioMode,
    isSeparating,
    canSeparateVocals,
    hasVocalStem,
    hasMusicStem,
    hasBestStems,
    playbackSource,
    spectrogramFilePath,
    refreshVocalStem,
    separateVocals,
    separateBest,
    setAudioMode,
  }
}
