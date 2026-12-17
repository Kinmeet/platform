<script setup lang="ts">
import { isFormRoute } from '#shared/routes'

// The spam check on a form built in the forms builder, when its settings ask
// for one (S5, #20, ADR-0011). The script loads only when this component
// mounts, and only on a form route, because the security policy allows
// Cloudflare's origin nowhere else. The form calls
// getToken() when Send is pressed and reset() after every send. Place it
// straight after the Send button, so the notice sits next to it.
//
// The form owns focus after a send: it moves focus to its error summary or
// confirmation as usual. This component only puts focus back on whatever
// had it (normally Send) when the "tick the box" widget closes, so a
// keyboard user isn't dropped at the top of the page (2.4.3).
// `action` is the form's slug; the server checks the token was made for it.
// `quiet` hides the "couldn't load" line and its button while the form's own problem box says
// the same thing after Send, so the message is on the page once.
const props = defineProps<{ action: string; quiet?: boolean }>()

const { t, locale } = useI18n()
const route = useRoute()
const config = useRuntimeConfig()

const root = ref<HTMLElement | null>(null)
const container = ref<HTMLElement | null>(null)
const status = ref<'loading' | 'ready' | 'unavailable'>('loading')
const interactive = ref(false)
let widget: TurnstileWidget | null = null
let focusBefore: HTMLElement | null = null
// Settles once the script has loaded or given up, so a Send pressed while
// it's still loading waits for it rather than failing (#17). A retry starts
// a new one.
let loaded: Promise<void> = Promise.resolve()

// Status text lives in one region that is always on the page, so screen
// readers announce each change (4.1.3). "Couldn't load" is polite here
// because it can arrive while someone is typing; the form repeats it in its
// error summary when Send is pressed.
// `quiet` hides only "couldn't load", which the form's problem box says then; trying again and
// being ready are said here either way, so a retry from the box is heard too (4.1.3).
const statusText = computed(() => {
  if (interactive.value) return t('forms.turnstile.interactive')
  if (retrying.value) return t('forms.turnstile.retrying')
  if (status.value === 'unavailable') return props.quiet ? '' : t('forms.turnstile.unavailable')
  if (retried.value && status.value === 'ready') return t('forms.turnstile.ready')
  return ''
})

function onInteractive(needed: boolean) {
  const closing = interactive.value && !needed
  interactive.value = needed
  if (closing && focusBefore?.isConnected) focusBefore.focus()
}

/** Loads the script and draws the widget. True once the spam check is ready. */
async function load(): Promise<boolean> {
  const siteKey = config.public.turnstileSiteKey
  if (!siteKey || !isFormRoute(route.path) || !root.value || !container.value) {
    status.value = 'unavailable'
    return false
  }
  status.value = 'loading'
  try {
    const api = await loadTurnstileScript(TURNSTILE_SCRIPT_SRC, TURNSTILE_LOAD_TIMEOUT_MS)
    widget = createTurnstileWidget(api, container.value, {
      sitekey: siteKey,
      action: props.action,
      language: locale.value,
      // Measured on the wrapper, because the widget's own box is empty until it renders.
      width: root.value.clientWidth,
      onInteractive,
    })
    status.value = 'ready'
    return true
  } catch {
    status.value = 'unavailable'
    return false
  }
}

// The button stays, busy, while it tries, and takes focus back if it fails again.
const retrying = ref(false)
const retried = ref(false)
const retryButtonId = useId()
/**
 * Tries to load the spam check again, in place, so nobody has to reload the page and lose their
 * answers. Once it is ready, focus goes to the form's Send button, where it is needed next.
 */
async function retry(): Promise<boolean> {
  if (widget) return true
  if (retrying.value) return false
  retrying.value = true
  const ready = load()
  loaded = ready.then(() => undefined)
  const done = await ready
  retrying.value = false
  retried.value = done
  if (done)
    root.value?.closest('form')?.querySelector<HTMLElement>('button[type="submit"]')?.focus()
  else if (!props.quiet) {
    await nextTick()
    document.getElementById(retryButtonId)?.focus()
  }
  return done
}

onMounted(() => {
  loaded = load().then(() => undefined)
})

onBeforeUnmount(() => widget?.remove())

defineExpose({
  /** A fresh token, or a TurnstileError with reason `unavailable` or `failed`. */
  getToken: async () => {
    if (document.activeElement instanceof HTMLElement) focusBefore = document.activeElement
    await loaded
    if (!widget) throw new TurnstileError('unavailable')
    return widget.getToken()
  },
  reset: () => widget?.reset(),
  retry,
})
</script>

<template>
  <div ref="root" class="turnstile">
    <p
      :class="[
        'turnstile__status',
        { 'turnstile__status--error': status === 'unavailable' && !interactive },
      ]"
      role="status"
    >
      {{ statusText }}
    </p>
    <UButton
      v-if="(status === 'unavailable' || retrying) && !quiet"
      :id="retryButtonId"
      type="button"
      class="mb-3"
      :loading="retrying"
      :label="t('forms.turnstile.retry')"
      color="neutral"
      variant="outline"
      @click="retry"
    />
    <div ref="container" class="turnstile__widget" />
    <p class="turnstile__notice muted small">{{ t('forms.turnstile.notice') }}</p>
  </div>
</template>
