<script setup lang="ts">
import { dataPage } from '#shared/pages/data'
import { privacyPage } from '#shared/pages/privacy'
import { purposes, type PurposeId } from '#shared/privacy/purposes'
import { hasPage } from '#shared/site-nav'

// How we handle data (plan 6.3, #302): one row per purpose in the registry, with how long it is
// kept and who can read it. Rows, keeping times and readers all come from `purposes.ts`, so the
// page can't drift from what the code does (plan 15.1). What each purpose is and why are the
// privacy notice's words for it, so the two pages name it the same way. It's a 404 until the
// founder publishes it with the notice.
const { t } = useI18n()

// A 404 until published, except to a signed-in admin, who sees it marked as a draft.
const draftPreview = useDraftPreview(dataPage.published, dataPage.path)

// Words a purpose's row adds after its keeping rule, from the notice, so the two pages say the same.
// An application that is taken forward becomes part of the trustee or volunteer record (P3).
const alsoKept: Partial<Record<PurposeId, string>> = {
  trustee_application: 'privacy.keep.trustee_record',
  volunteer_application: 'privacy.keep.volunteer_record',
}

const rows = (Object.keys(purposes) as PurposeId[]).map((id) => {
  const { retention, readers } = purposes[id]
  const months = retention.months
  const also = alsoKept[id]
  return {
    id,
    keep: [
      t(`data_page.keep.${retention.base}`, { months }),
      ...('backstop' in retention && retention.backstop
        ? [t(`data_page.keep.${retention.backstop}`, { months })]
        : []),
      ...(also ? [t(also)] : []),
    ],
    readers: readers.map((role) => t(`data_page.readers.${role}`)),
  }
})

// The notice link waits for its page, like the footer's.
const privacyLink = hasPage(privacyPage.path)

useHead({
  title: () => t('data_page.page_title'),
  meta: [{ name: 'description', content: () => t('data_page.intro') }],
})
</script>

<template>
  <div class="privacy-page">
    <DraftNotice v-if="draftPreview" />
    <div class="privacy-intro">
      <h1>{{ t('data_page.title') }}</h1>
      <p class="lede">{{ t('data_page.intro') }}</p>
      <p>{{ t('data_page.generated') }}</p>
      <i18n-t v-if="privacyLink" keypath="data_page.privacy" tag="p" scope="global">
        <template #link>
          <NuxtLink :to="privacyPage.path">{{ t('data_page.privacy_link') }}</NuxtLink>
        </template>
      </i18n-t>
    </div>

    <div class="privacy-sections">
      <section class="patch">
        <h2 id="what-our-forms-collect">{{ t('data_page.table.heading') }}</h2>
        <div class="privacy-table">
          <!-- On a narrow screen the rows stack (privacy.css), which drops table semantics in some
               browsers, so the roles are explicit. Each cell repeats its column header from
               data-label. -->
          <table role="table" aria-labelledby="what-our-forms-collect">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">{{ t('data_page.table.what') }}</th>
                <th role="columnheader" scope="col">{{ t('data_page.table.why') }}</th>
                <th role="columnheader" scope="col">{{ t('data_page.table.keep') }}</th>
                <th role="columnheader" scope="col">{{ t('data_page.table.readers') }}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              <tr v-for="row in rows" :key="row.id" role="row" :data-purpose="row.id">
                <th role="rowheader" scope="row">{{ t(`privacy.why.${row.id}.what`) }}</th>
                <td role="cell" :data-label="t('data_page.table.why')">
                  {{ t(`privacy.why.${row.id}.why`) }}
                </td>
                <td role="cell" :data-label="t('data_page.table.keep')" data-column="keep">
                  <p v-for="line in row.keep" :key="line">{{ line }}</p>
                </td>
                <td role="cell" :data-label="t('data_page.table.readers')" data-column="readers">
                  <!-- role="list" keeps the item count announced where list-style: none drops it. -->
                  <ul class="data-readers" role="list">
                    <li v-for="reader in row.readers" :key="reader">{{ reader }}</li>
                  </ul>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>{{ t('data_page.founder_roles') }}</p>
        <p>{{ t('data_page.automatic') }}</p>
        <p data-testid="data-safeguarding">{{ t('data_page.safeguarding') }}</p>
      </section>
    </div>
  </div>
</template>
