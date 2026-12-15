<script setup lang="ts">
// The form's words in each other language it is offered in (ADR-0011). Each piece shows its
// English beside its translation. When the English changes later, the translation is marked as
// out of date until someone checks it, because a form is only offered in a language once every
// piece is translated and current.
import {
  SOURCE_LOCALE,
  textEntries,
  translate,
  translationGaps,
  type Definition,
  type TranslatedLocale,
} from '#shared/forms/engine'

defineProps<{ locked: boolean }>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()

const def = computed(() => draft.definition.value)
const locales = computed(
  () =>
    (draft.settings.value.locales ?? []).filter(
      (locale) => locale !== SOURCE_LOCALE,
    ) as TranslatedLocale[],
)
const entries = computed(() => textEntries(def.value))
const gaps = computed(
  () => new Map(locales.value.map((locale) => [locale, translationGaps(def.value, locale)])),
)

const label = (key: string) => {
  const [, part] = key.split('.', 2)
  return t(`forms.builder.translations.parts.${(part ?? key).replace(/:.*/, '')}`)
}
const value = (locale: TranslatedLocale, key: string) =>
  def.value.translations?.[locale]?.[key]?.text ?? ''
const state = (locale: TranslatedLocale, key: string) => {
  const gap = gaps.value.get(locale)
  if (gap?.missing.includes(key)) return 'missing'
  if (gap?.outdated.includes(key)) return 'outdated'
  return null
}

function set(locale: TranslatedLocale, key: string, text: string) {
  draft.apply({ definition: translate(def.value, locale, key, text) }, `${locale}:${key}`)
}
function tidy(locale: TranslatedLocale) {
  const unknown = new Set(gaps.value.get(locale)?.unknown ?? [])
  const kept = Object.fromEntries(
    Object.entries(def.value.translations?.[locale] ?? {}).filter(([key]) => !unknown.has(key)),
  )
  const next: Definition = {
    ...def.value,
    translations: { ...def.value.translations, [locale]: kept },
  }
  draft.apply({ definition: next })
}
</script>

<template>
  <section class="forms-translations" aria-labelledby="forms-translations-heading">
    <h2 id="forms-translations-heading">{{ t('forms.builder.translations.heading') }}</h2>
    <p v-if="locales.length === 0">{{ t('forms.builder.translations.none') }}</p>
    <div v-for="locale in locales" :key="locale" class="forms-translations__locale">
      <h3>{{ t(`forms.builder.languages.${locale}`) }}</h3>
      <p>
        {{
          t('forms.builder.translations.count', {
            missing: gaps.get(locale)?.missing.length ?? 0,
            outdated: gaps.get(locale)?.outdated.length ?? 0,
          })
        }}
      </p>
      <UButton
        v-if="(gaps.get(locale)?.unknown.length ?? 0) > 0 && !locked"
        variant="outline"
        :label="t('forms.builder.translations.tidy')"
        @click="tidy(locale)"
      />
      <fieldset :disabled="locked" class="forms-translations__list">
        <legend class="sr-only">{{ t(`forms.builder.languages.${locale}`) }}</legend>
        <div v-for="entry in entries" :key="entry.key" class="forms-translations__entry">
          <UFormField
            :label="label(entry.key)"
            :description="entry.text"
            :error="
              state(locale, entry.key)
                ? t(`forms.builder.translations.${state(locale, entry.key)}`)
                : undefined
            "
          >
            <UTextarea
              :model-value="value(locale, entry.key)"
              :lang="locale"
              autoresize
              :rows="1"
              class="w-full"
              @update:model-value="set(locale, entry.key, String($event))"
            />
          </UFormField>
          <UButton
            v-if="state(locale, entry.key) === 'outdated' && !locked"
            variant="ghost"
            size="xs"
            :label="t('forms.builder.translations.still_right')"
            @click="set(locale, entry.key, value(locale, entry.key))"
          />
        </div>
      </fieldset>
    </div>
  </section>
</template>
