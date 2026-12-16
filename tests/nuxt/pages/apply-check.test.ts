import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineEventHandler } from 'h3'
import { describe, expect, it, vi } from 'vitest'
import ApplyPage from '../../../app/pages/roles/[role]/apply.vue'
import type { Definition } from '../../../shared/forms/engine'
import { purposes } from '../../../shared/privacy/purposes'

// Moving onto a form page loads a fresh document in the browser (#20); here the test's router
// stays in the page, so the guard is turned off for the move onto the application.
vi.mock('../../../shared/routes', async (original) => ({
  ...(await original<typeof import('../../../shared/routes')>()),
  crossesFormBoundary: () => false,
}))

// "Where this goes" on the trustee application's check step (#310, Ezra and Kit on #331): the
// fixed note and the SG6 paragraph, with the keeping time from P3. A made-up one-page form.
const definition: Definition = {
  format: 1,
  presentation: { title: 'Sample application', review: true },
  pages: [
    {
      id: 'p1',
      title: 'Sample page',
      items: [
        {
          kind: 'question',
          id: 'sure',
          key: 'sure',
          type: 'yesno',
          label: 'A made-up question?',
          required: true,
          dataClass: 'internal',
        },
      ],
    },
  ],
}
// The open trustee role, as /api/roles/trustee gives it (ADR-0020). Made-up words.
registerEndpoint('/api/roles/trustee', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    role: {
      slug: 'trustee',
      status: 'open',
      purpose: 'trustee_application',
      title: 'Sample trustee',
      summary: 'A made-up summary.',
      tags: [],
      page: {
        apply: 'Apply',
        sections: [],
        glance: [],
        next: [{ title: 'A made-up step', body: 'What happens next.' }],
      },
    },
  })),
})
registerEndpoint('/api/f/trustee', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: {
      slug: 'trustee',
      version: 1,
      locale: 'en-GB',
      locales: ['en-GB'],
      spamCheck: false,
      definition,
    },
  })),
})

describe('the trustee application’s check step', () => {
  it('says where the application goes and where a disclosure goes', async () => {
    const wrapper = await mountSuspended(ApplyPage, {
      route: '/roles/trustee/apply',
      attachTo: document.body,
    })
    const { t } = useNuxtApp().$i18n
    await flushPromises()
    expect(wrapper.find('[data-testid="where-it-goes"]').exists()).toBe(false)
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === t('forms.fill.continue'))!
      .trigger('click')
    await flushPromises()
    expect(wrapper.find('.forms-fill h1').text()).toBe(t('forms.fill.review.title'))
    const note = wrapper.find('[data-testid="where-it-goes"]')
    expect(note.text()).toContain(t('apply.where_it_goes.heading'))
    expect(note.text()).toContain(
      t('apply.where_it_goes.body', { months: purposes.trustee_application.retention.months }),
    )
    expect(note.text()).toContain(`${purposes.trustee_application.retention.months} months`)
    expect(note.text()).toContain(t('apply.where_it_goes.safety'))
    wrapper.unmount()
  })

  it('names exactly the readers P4 gives trustee applications', () => {
    // The note names them in words; if the readers change, the note must change with them.
    expect([...purposes.trustee_application.readers].sort()).toEqual(
      ['chair', 'safeguarding_lead', 'secretary'].sort(),
    )
    const { t } = useNuxtApp().$i18n
    expect(t('apply.where_it_goes.body', { months: 6 })).toContain(
      'Only the secretary, the chair, and the safeguarding lead and their deputy read it.',
    )
  })
})
