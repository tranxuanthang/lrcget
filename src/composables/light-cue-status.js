import { ref } from 'vue'

// Goes up when cue files may have changed (saved, or another folder chosen),
// so the track rows check again whether their song has light cues.
export const lightCuesVersion = ref(0)

export const notifyLightCuesChanged = () => {
  lightCuesVersion.value++
}
