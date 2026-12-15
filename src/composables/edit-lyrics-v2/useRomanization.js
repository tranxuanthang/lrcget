import { ref, watch } from 'vue'

// Latest result of an async romanizer for a reactive input. `getInput` returns
// the romanizer's arguments. The original text stays visible if it fails.
export function useRomanization(getInput, romanizer, emptyValue) {
  const result = ref(emptyValue)

  watch(
    () => JSON.stringify(getInput()),
    (_, __, onCleanup) => {
      let isStale = false
      onCleanup(() => {
        isStale = true
      })

      romanizer(...getInput()).then(
        value => {
          if (!isStale) result.value = value
        },
        error => {
          console.error('Romanization failed', error)
          if (!isStale) result.value = emptyValue
        }
      )
    },
    { immediate: true }
  )

  return result
}
