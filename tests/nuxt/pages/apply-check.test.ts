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

// Whether the privacy notice is published, so the note's link can be checked both ways. Every
// other page is as the site lists it.
const privacy = vi.hoisted(() => ({ published: false }))
vi.mock('../../../shared/site-nav', async (original) => {
  const nav = await original<typeof import('../../../shared/site-nav')>()
  return {
    ...nav,
    hasPage: (path: string, routes?: Parameters<typeof nav.hasPage>[1]) =>
      path === '/privacy' ? privacy.published : nav.hasPage(path, routes),
  }
})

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

// A made-up volunteer role whose form collects for the volunteer application purpose.
registerEndpoint('/api/roles/sample-helper', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    role: {
      slug: 'sample-helper',
      status: 'open',
      purpose: 'volunteer_application',
      title: 'Sample helper',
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
registerEndpoint('/api/f/sample-helper', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: {
      slug: 'sample-helper',
      version: 1,
      locale: 'en-GB',
      locales: ['en-GB'],
      spamCheck: false,
      definition,
    },
  })),
})

/** Answers the one question and goes on to the check step, then gives the "where" note. */
async function checkStepNote(role: string) {
  const wrapper = await mountSuspended(ApplyPage, {
    route: `/roles/${role}/apply`,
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
  return { wrapper, note: wrapper.find('[data-testid="where-it-goes"]'), t }
}

describe('another volunteer role’s check step', () => {
  it('says the application becomes part of the volunteer record, not the trustee record', async () => {
    const { wrapper, note, t } = await checkStepNote('sample-helper')
    const months = purposes.volunteer_application.retention.months
    expect(note.text()).toContain(t('apply.where_it_goes.body_volunteer', { months }))
    expect(note.text()).not.toContain('trustee record')
    expect(note.text()).toContain(t('apply.where_it_goes.safety'))
    wrapper.unmount()
  })

  it('names in its note exactly the readers P4 gives volunteer applications', () => {
    expect([...purposes.volunteer_application.readers].sort()).toEqual(
      ['chair', 'safeguarding_lead', 'secretary'].sort(),
    )
    const { t } = useNuxtApp().$i18n
    expect(t('apply.where_it_goes.body_volunteer', { months: 6 })).toContain(
      'Only the secretary, the chair, and the safeguarding lead and their deputy read it.',
    )
  })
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

// The note pointed to the privacy notice while that page was a 404 (A3, as Say hello does it), and
// its title was a paragraph where Say hello's is a heading (A18).
describe('the "where this goes" note', () => {
  it('has a heading at the level of the check step’s sections', async () => {
    const { wrapper, note, t } = await checkStepNote('trustee')
    const heading = note.find('h2')
    expect(heading.exists()).toBe(true)
    expect(heading.text()).toBe(t('apply.where_it_goes.heading'))
    wrapper.unmount()
  })

  it('says nothing about the privacy notice while that page is unpublished', async () => {
    privacy.published = false
    const { wrapper, note, t } = await checkStepNote('trustee')
    expect(note.text()).not.toContain(t('apply.where_it_goes.privacy_link'))
    expect(note.find('a').exists()).toBe(false)
    wrapper.unmount()
  })

  it('links the privacy notice once it is published', async () => {
    privacy.published = true
    try {
      const { wrapper, note, t } = await checkStepNote('sample-helper')
      const link = note.find('a')
      expect(link.text()).toBe(t('apply.where_it_goes.privacy_link'))
      expect(link.attributes('href')).toBe('/privacy')
      wrapper.unmount()
    } finally {
      privacy.published = false
    }
  })
})
