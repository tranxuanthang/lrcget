import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('vue-toastification', () => ({ useToast: () => ({ error: toastError }) }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('playTrack', () => {
  it('shows an error toast when a library track cannot be played', async () => {
    invoke.mockRejectedValue('Could not detect the sample rate of the audio')
    const { usePlayer } = await import('./player.js')

    usePlayer().playTrack({ id: 1, title: 'Back in Black' })

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'Failed to play track: Could not detect the sample rate of the audio'
      )
    )
  })

  it('shows an error toast when a file track cannot be played', async () => {
    invoke.mockRejectedValue('No such file or directory (os error 2)')
    const { usePlayer } = await import('./player.js')

    usePlayer().playTrack({ file_path: '/music/missing.m4a', title: 'Missing' })

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'Failed to play track: No such file or directory (os error 2)'
      )
    )
  })

  it('does not show a toast when playback starts', async () => {
    invoke.mockResolvedValue(null)
    const { usePlayer } = await import('./player.js')

    usePlayer().playTrack({ id: 1, title: 'Back in Black' })

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('play_track', expect.anything()))
    await Promise.resolve()
    expect(toastError).not.toHaveBeenCalled()
  })
})
