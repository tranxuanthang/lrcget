<template>
  <div class="flex-none flex gap-2 items-center">
    <div class="flex-none flex">
      <VTooltip theme="lrcget-tooltip">
        <button
          class="button text-sm px-5 h-8 w-24 rounded-l-full rounded-r-none border-r inline-flex items-center justify-center gap-1.5"
          :class="{ 'button-primary': isDirty, 'button-disabled': !isDirty }"
          :disabled="!isDirty"
          @click="emit('save')"
        >
          <ContentSave class="text-base" />
          Save
        </button>

        <template #popper>
          <div class="text-xs font-bold">
            Save lyrics
            <span class="text-[0.65rem] text-neutral-800 bg-neutral-50 px-1 rounded-full">Ctrl+S</span>
          </div>
        </template>
      </VTooltip>

      <VDropdown theme="lrcget-dropdown" placement="bottom-start" @show="refreshEmbedConfig">
        <button
          class="button text-sm px-2 py-1.5 h-8 rounded-r-full rounded-l-none button-normal"
          type="button"
        >
          <ChevronDown class="text-base" />
        </button>

        <template #popper>
          <div class="dropdown-container">
            <div class="dropdown-section-label">Publish lyrics into your LRCLIB instance:</div>
            <div class="px-2 py-2">
              <button
                v-close-popper
                class="button button-primary w-full text-sm h-8 rounded"
                @click="emit('save-and-publish')"
              >
                Save and Publish
              </button>
            </div>

            <div class="dropdown-divider" />
            <div class="dropdown-section-label">Export to track's directory:</div>

            <label class="dropdown-item">
              <CheckboxButton
                id="write-yaml-at-save"
                v-model="writeYamlAtSave"
                name="write-yaml-at-save"
              >
                <span class="dropdown-label">Write yaml at save</span>
              </CheckboxButton>
            </label>
            <label class="dropdown-item">
              <CheckboxButton
                id="export-plain-text"
                v-model="exportPlainText"
                name="export-plain-text"
              >
                <span class="dropdown-label">Plain lyrics (.txt)</span>
              </CheckboxButton>
            </label>
            <label class="dropdown-item">
              <CheckboxButton
                id="export-synced-lrc"
                v-model="exportSyncedLrc"
                name="export-synced-lrc"
              >
                <span class="dropdown-label">Synced lyrics (.lrc)</span>
              </CheckboxButton>
            </label>

            <label
              class="dropdown-item"
              :class="{ 'opacity-50 cursor-not-allowed': !tryEmbedLyrics }"
            >
              <CheckboxButton
                id="embed-into-track"
                v-model="embedIntoTrack"
                name="embed-into-track"
                :disabled="!tryEmbedLyrics"
              >
                <span class="dropdown-label">Embed into track</span>
              </CheckboxButton>
            </label>

            <div class="px-2 py-2">
              <button
                v-close-popper
                class="button w-full text-sm h-8 rounded"
                :class="
                  hasSelectedExportFormat && !isExporting ? 'button-primary' : 'button-disabled'
                "
                :disabled="!hasSelectedExportFormat || isExporting"
                type="button"
                @click="handleExportClick"
              >
                {{ isExporting ? 'Saving and exporting...' : 'Save and export' }}
              </button>
            </div>
          </div>
        </template>
      </VDropdown>
    </div>

    <VTooltip theme="lrcget-tooltip">
      <button
        class="button text-sm px-3 py-1.5 h-8 rounded-full button-normal inline-flex items-center justify-center"
        @click="emit('debug')"
      >
        <Bug class="text-base" />
      </button>

      <template #popper>
        <div class="text-xs font-bold">View YAML debug</div>
      </template>
    </VTooltip>

    <VTooltip theme="lrcget-tooltip">
      <button
        class="button text-sm px-3 py-1.5 h-8 rounded-full inline-flex items-center justify-center"
        :class="
          !canSeparateVocals || isSeparatingVocals
            ? 'button-disabled'
            : hasVocalStem
              ? 'button-primary'
              : 'button-normal'
        "
        :disabled="!canSeparateVocals || isSeparatingVocals"
        @click="emit('separate-vocals')"
      >
        <Loading v-if="isSeparatingVocals" class="text-base animate-spin" />
        <AccountVoice v-else class="text-base" />
      </button>

      <template #popper>
        <div class="text-xs font-bold">
          {{ vocalStemTooltip }}
        </div>
      </template>
    </VTooltip>

    <VTooltip v-if="canSeparateVocals && !hasBestStems" theme="lrcget-tooltip">
      <button
        class="button text-sm px-3 py-1.5 h-8 rounded-full inline-flex items-center justify-center"
        :class="isSeparatingVocals ? 'button-disabled' : 'button-normal'"
        :disabled="isSeparatingVocals"
        aria-label="Best quality stems"
        @click="emit('separate-best')"
      >
        <StarFourPoints class="text-base" />
      </button>

      <template #popper>
        <div class="text-xs font-bold">Best quality stems (htdemucs_ft): slow, run it while AFK</div>
      </template>
    </VTooltip>
  </div>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import ChevronDown from '~icons/mdi/chevron-down'
import ContentSave from '~icons/mdi/content-save'
import Bug from '~icons/mdi/bug'
import AccountVoice from '~icons/mdi/account-voice'
import StarFourPoints from '~icons/mdi/star-four-points'
import Loading from '~icons/mdi/loading'
import CheckboxButton from '@/components/common/CheckboxButton.vue'
import { invoke } from '@tauri-apps/api/core'

const props = defineProps({
  isDirty: {
    type: Boolean,
    required: true,
  },
  writeYamlAtSave: {
    type: Boolean,
    default: false,
  },
  isExporting: {
    type: Boolean,
    default: false,
  },
  canSeparateVocals: {
    type: Boolean,
    default: false,
  },
  isSeparatingVocals: {
    type: Boolean,
    default: false,
  },
  hasVocalStem: {
    type: Boolean,
    default: false,
  },
  hasBestStems: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'save',
  'save-and-publish',
  'export',
  'debug',
  'separate-vocals',
  'separate-best',
  'update:writeYamlAtSave',
])

const exportPlainText = ref(false)
const exportSyncedLrc = ref(false)
const embedIntoTrack = ref(false)
const tryEmbedLyrics = ref(false)

const refreshEmbedConfig = async () => {
  const config = await invoke('get_config')
  tryEmbedLyrics.value = config.try_embed_lyrics
}

onMounted(refreshEmbedConfig)

const writeYamlAtSave = computed({
  get: () => props.writeYamlAtSave,
  set: value => emit('update:writeYamlAtSave', Boolean(value)),
})

const hasSelectedExportFormat = computed(
  () => exportPlainText.value || exportSyncedLrc.value || embedIntoTrack.value
)

const handleExportClick = () => {
  if (!hasSelectedExportFormat.value) {
    return
  }

  emit('export', {
    plainText: exportPlainText.value,
    syncedLrc: exportSyncedLrc.value,
    embedIntoTrack: embedIntoTrack.value,
  })
}

const vocalStemTooltip = computed(() => {
  if (props.isSeparatingVocals) {
    return 'Separating the stems…'
  }
  if (!props.canSeparateVocals) {
    return 'No audio file to separate'
  }
  if (props.hasVocalStem) {
    return props.hasBestStems ? 'Stems ready (htdemucs_ft)' : 'Stems ready'
  }
  return 'Separate voice and music with Demucs (the light cues use the same stems)'
})
</script>

<style scoped>
.dropdown-container {
  @apply p-1 min-w-[17rem];
}

.dropdown-item {
  @apply flex items-center px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-700 rounded cursor-pointer h-8 gap-2 w-full;
}

.dropdown-divider {
  @apply h-px bg-neutral-100 dark:bg-neutral-700 my-1;
}

.dropdown-label {
  @apply text-neutral-800 dark:text-neutral-300 text-sm font-bold;
}

.dropdown-section-label {
  @apply text-xs uppercase font-bold text-neutral-900 dark:text-neutral-400 px-2 py-1;
}
</style>
