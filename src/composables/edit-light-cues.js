import { ref } from 'vue'
import { useModal } from 'vue-final-modal'
import EditLightCues from '@/components/library/EditLightCues.vue'

const editingTrack = ref(null)

export function useEditLightCues() {
  const { open: openModal, close: closeModal } = useModal({
    component: EditLightCues,
    attrs: {
      track: editingTrack,
      onClose() {
        closeModal()
      },
      onClosed() {
        editingTrack.value = null
      },
    },
  })

  const editLightCues = track => {
    editingTrack.value = track
    openModal()
  }

  return { editLightCues }
}
