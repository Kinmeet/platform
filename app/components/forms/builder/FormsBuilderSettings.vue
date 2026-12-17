<script setup lang="ts">
// A form's settings beside its questions (ADR-0011): who reads the answers, how long they are
// kept, who may open it and which languages it is offered in. The purpose sets the limits; a form
// may only narrow its readers and shorten its keeping time. The same checks run again on publish.
import { problemKey, type AnyProblem } from '#shared/forms/builder/problems'
import { LOCALES, SOURCE_LOCALE, type Locale } from '#shared/forms/engine'
import type { Audience, FormSettings } from '#shared/forms/policy'
import { findPurpose } from '#shared/privacy/purposes'
import { p4Roles, type P4Role } from '#shared/privacy/roles'

const props = defineProps<{ problems: readonly AnyProblem[]; locked: boolean }>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()

const settings = computed(() => draft.settings.value)
const purpose = computed(() => findPurpose(settings.value.purpose))

const readerItems = computed(() =>
  (purpose.value?.readers ?? []).map((role) => ({
    value: role,
    label: t(`forms.builder.roles.${role}`),
  })),
)
const roleItems = computed(() =>
  p4Roles.map((role) => ({ value: role, label: t(`forms.builder.roles.${role}`) })),
)
const audienceItems = computed(() =>
  (['anyone', 'signed_in', 'role'] as const).map((value) => ({
    value,
    label: t(`forms.builder.settings.audience_${value}`),
    description: t(`forms.builder.settings.audience_${value}_help`),
  })),
)
const localeItems = computed(() =>
  LOCALES.map((value) => ({
    value,
    label: t(`forms.builder.languages.${value}`),
    disabled: value === SOURCE_LOCALE,
  })),
)

function set(next: Partial<FormSettings>, merge?: string) {
  const merged = { ...settings.value, ...next } as FormSettings & Record<string, unknown>
  for (const key of Object.keys(next) as (keyof FormSettings)[])
    if (next[key] === undefined) Reflect.deleteProperty(merged, key)
  draft.apply({ settings: merged }, merge)
}
function setRetention(value: number | null | undefined) {
  set({ retentionMonths: value ? Math.round(value) : undefined }, 'retention')
}
function setAudience(value: Audience) {
  set({
    audience: value,
    audienceRoles: value === 'role' ? (settings.value.audienceRoles ?? []) : undefined,
  })
}
function setLocales(value: Locale[]) {
  const chosen = LOCALES.filter((locale) => locale === SOURCE_LOCALE || value.includes(locale))
  set({ locales: chosen.length > 1 ? chosen : undefined })
}
const said = (field: string) =>
  props.problems
    .filter((p) => p.at === `settings.${field}`)
    .map((p) => t(problemKey(p), p.params ?? {}))
    .join(' ') || undefined
</script>

<template>
  <section class="forms-settings" aria-labelledby="forms-settings-heading">
    <h2 id="forms-settings-heading">{{ t('forms.builder.settings.heading') }}</h2>
    <fieldset :disabled="locked" class="forms-details__fields">
      <div>
        <h3>{{ t('forms.builder.settings.purpose') }}</h3>
        <p>
          {{ purpose ? t(`forms.builder.purposes.${settings.purpose}`) : settings.purpose }}
        </p>
        <p v-if="purpose" class="forms-settings__note">
          {{ t('forms.builder.settings.purpose_help', { months: purpose.retention.months }) }}
        </p>
      </div>

      <UFormField :help="t('forms.builder.settings.readers_help')" :error="said('readers')">
        <UCheckboxGroup
          :legend="t('forms.builder.settings.readers')"
          :ui="{ legend: 'font-medium' }"
          :model-value="[...settings.readers]"
          :items="readerItems"
          @update:model-value="set({ readers: $event as P4Role[] })"
        />
      </UFormField>

      <UFormField
        :label="t('forms.builder.settings.retention')"
        :help="
          t('forms.builder.settings.retention_help', { months: purpose?.retention.months ?? 0 })
        "
        :error="said('retentionMonths')"
      >
        <UInputNumber
          :model-value="settings.retentionMonths ?? null"
          :min="1"
          :max="purpose?.retention.months ?? 120"
          :placeholder="String(purpose?.retention.months ?? '')"
          @update:model-value="setRetention($event)"
        />
      </UFormField>

      <UFormField :error="said('audience')">
        <URadioGroup
          :legend="t('forms.builder.settings.audience')"
          :ui="{ legend: 'font-medium' }"
          :model-value="settings.audience"
          :items="audienceItems"
          @update:model-value="setAudience($event as Audience)"
        />
      </UFormField>
      <UFormField v-if="settings.audience === 'role'">
        <UCheckboxGroup
          :legend="t('forms.builder.settings.audience_roles')"
          :ui="{ legend: 'font-medium' }"
          :model-value="[...(settings.audienceRoles ?? [])]"
          :items="roleItems"
          @update:model-value="set({ audienceRoles: $event as P4Role[] })"
        />
      </UFormField>

      <UFormField :help="t('forms.builder.settings.languages_help')">
        <UCheckboxGroup
          :legend="t('forms.builder.settings.languages')"
          :ui="{ legend: 'font-medium' }"
          :model-value="[...(settings.locales ?? [SOURCE_LOCALE])]"
          :items="localeItems"
          @update:model-value="setLocales($event as Locale[])"
        />
      </UFormField>
    </fieldset>
  </section>
</template>
