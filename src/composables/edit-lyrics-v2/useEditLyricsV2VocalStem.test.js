import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { ask } from '@tauri-apps/plugin-dialog'
import { buildPlaybackSource, useEditLyricsV2VocalStem } from './useEditLyricsV2VocalStem.js'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn() }))

const librarySource = {
  type: 'library',
  id: 42,
  file_path: '/music/song.flac',
  title: 'Song',
  album_name: 'Album',
  artist_name: 'Artist',
  album_artist_name: 'Artist',
  duration: 180,
}

const stems = { vocals: '/cache/vocals.flac', instrumental: '/cache/music.stems' }
const asFile = file_path => ({
  type: 'file',
  file_path,
  title: 'Song',
  album_name: 'Album',
  artist_name: 'Artist',
  album_artist_name: 'Artist',
  duration: 180,
})

describe('buildPlaybackSource', () => {
  it('keeps the original source in song mode', () => {
    expect(buildPlaybackSource(librarySource, 'song', stems)).toBe(librarySource)
  })

  it('plays the voice, or the other stems together, as a file', () => {
    expect(buildPlaybackSource(librarySource, 'vocals', stems)).toEqual(asFile(stems.vocals))
    expect(buildPlaybackSource(librarySource, 'music', stems)).toEqual(asFile(stems.instrumental))
  })

  it('falls back to the original source when there is no stem', () => {
    expect(buildPlaybackSource(librarySource, 'vocals', {})).toBe(librarySource)
    expect(buildPlaybackSource(librarySource, 'music', { vocals: 'v' })).toBe(librarySource)
  })
})

describe('useEditLyricsV2VocalStem', () => {
  const toast = { info: () => 1, success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }

  it('alternates voice and music, and goes back to the song when another has no stems', async () => {
    const audioSource = ref(librarySource)
    const editor = useEditLyricsV2VocalStem({ audioSource, toast })
    invoke.mockResolvedValueOnce(stems)
    await editor.refreshVocalStem()
    editor.setAudioMode('vocals')
    expect(editor.spectrogramFilePath.value).toBe(stems.vocals)
    editor.setAudioMode('music')
    expect(editor.playbackSource.value.file_path).toBe(stems.instrumental)

    audioSource.value = { ...librarySource, file_path: '/music/other.flac' }
    invoke.mockResolvedValueOnce({})
    await editor.refreshVocalStem()
    expect(editor.audioMode.value).toBe('song')
    editor.setAudioMode('music')
    expect(editor.audioMode.value).toBe('song')
  })

  it('separates only when the voice or the music is missing', async () => {
    const editor = useEditLyricsV2VocalStem({ audioSource: ref(librarySource), toast })
    invoke.mockReset()
    invoke.mockResolvedValueOnce(stems)
    await editor.separateVocals()
    await editor.separateVocals()
    expect(invoke.mock.calls).toEqual([
      ['separate_cue_stems', { filePath: '/music/song.flac', best: false }],
    ])
    expect(editor.hasMusicStem.value).toBe(true)
  })

  it('asks before the slow model, and only makes its stems once', async () => {
    const best = {
      vocals: 'C:\\stems\\htdemucs_ft\\vocals.flac',
      instrumental: 'C:\\stems\\htdemucs_ft\\music.stems',
    }
    const editor = useEditLyricsV2VocalStem({ audioSource: ref(librarySource), toast })
    invoke.mockReset()
    invoke.mockResolvedValueOnce(stems)
    await editor.refreshVocalStem()
    expect(editor.hasBestStems.value).toBe(false)
    ask.mockResolvedValueOnce(false)
    await editor.separateBest()
    expect(invoke).toHaveBeenCalledTimes(1)

    invoke.mockResolvedValueOnce(best)
    ask.mockResolvedValue(true)
    await editor.separateBest()
    await editor.separateBest()
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenLastCalledWith('separate_cue_stems', {
      filePath: '/music/song.flac',
      best: true,
    })
    editor.setAudioMode('vocals')
    expect(editor.playbackSource.value.file_path).toBe(best.vocals)
  })
})
