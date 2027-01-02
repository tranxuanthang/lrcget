import { ask } from '@tauri-apps/plugin-dialog'

// Demucs' slow model. Its stems are kept beside the usual ones and used instead of them.
export const BEST_MODEL = 'htdemucs_ft'

export const areBest = stems =>
  ['vocals', 'instrumental'].every(name =>
    (stems?.[name] ?? '').split(/[\\/]/).includes(BEST_MODEL)
  )

export const confirmBest = () =>
  ask(
    `${BEST_MODEL} separates the song a bit cleaner, but it is about 4 times slower: some minutes per song, with the graphics card busy all that time.\n\nIt's better to leave it running while you are away (AFK). The stems you already have are kept.`,
    { title: 'Best quality stems', kind: 'warning', okLabel: 'Generate', cancelLabel: 'Not now' }
  )
