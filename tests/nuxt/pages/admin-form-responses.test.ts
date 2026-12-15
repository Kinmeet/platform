import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Responses from '../../../app/pages/admin/forms/[id]/responses.vue'
import type { Definition } from '../../../shared/forms/engine'

// A form's responses (ADR-0011, #173), against mocked admin routes. Made-up data only.
const FORM_ID = '00000000-0000-4000-8000-00000000f0bb'
const RESPONSE_ID = '00000000-0000-4000-8000-0000000a0001'
const base = `/api/admin/f/${FORM_ID}`

const definition: Definition = {
  format: 1,
  pages: [
    {
      id: 'page-1',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'q-name',
          key: 'community_name',
          type: 'text.short',
          label: 'Community name',
          dataClass: 'personal',
        },
        {
          kind: 'question',
          id: 'q-adult',
          key: 'adult',
          type: 'choice.single',
          label: 'Are you 18 or over?',
          dataClass: 'internal',
          options: [
            { id: 'o-yes', label: 'Yes' },
            { id: 'o-no', label: 'No' },
          ],
        },
        {
          kind: 'question',
          id: 'q-why',
          key: 'why',
          type: 'text.long',
          label: 'Why would you like to help?',
          dataClass: 'personal',
        },
      ],
    },
  ],
  workflow: {
    stages: [
      { key: 'new', name: 'New', kind: 'open' },
      { key: 'approved', name: 'Accepted', kind: 'approved' },
      { key: 'declined', name: 'Not taken forward', kind: 'declined' },
    ],
    transitions: [
      {
        key: 'accept',
        from: 'new',
        to: 'approved',
        label: 'Accept',
        who: 'staff',
        needsReason: true,
      },
      {
        key: 'decline',
        from: 'new',
        to: 'declined',
        label: 'Decline',
        who: 'staff',
        needsReason: true,
      },
    ],
  },
} as Definition

let stage: string
let posts: { path: string; body: unknown }[]
let refusal: { status: number; error: string } | null
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  stage = 'new'
  posts = []
  refusal = null
})
afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

registerEndpoint(base, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    form: { id: FORM_ID, slug: 'sample-form', status: 'open', liveVersion: 1 },
    live: { id: 'version-1', state: 'live', number: 1, definition },
    working: null,
  })),
})
registerEndpoint(`${base}/responses`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    responses: [{ id: RESPONSE_ID, stage, receivedAt: 1_798_000_000, locale: 'en-GB' }],
  })),
})
registerEndpoint(`${base}/responses/${RESPONSE_ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    response: {
      id: RESPONSE_ID,
      stage,
      receivedAt: 1_798_000_000,
      versionId: 'version-1',
      locale: 'en-GB',
      address: 'test.person@example.com',
      answers: { 'q-name': 'Sample Group', 'q-adult': 'o-yes', 'q-why': 'A made-up reason.' },
      moves:
        stage === 'new'
          ? []
          : [
              {
                transition: 'accept',
                from: 'new',
                to: stage,
                reason: 'Made-up reason',
                at: 1_798_100_000,
              },
            ],
    },
    version: { number: 1, definition },
  })),
})
for (const path of ['move', 'delete', 'safeguarding']) {
  registerEndpoint(`${base}/responses/${RESPONSE_ID}/${path}`, {
    method: 'POST',
    handler: defineEventHandler(async (event) => {
      const body = path === 'move' ? await readBody(event) : undefined
      posts.push({ path, body })
      if (refusal) {
        setResponseStatus(event, refusal.status)
        return { ok: false, error: refusal.error }
      }
      if (path === 'move') stage = 'approved'
      return { ok: true }
    }),
  })
}

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>

async function mount() {
  const wrapper = await mountSuspended(Responses, {
    route: `/admin/forms/${FORM_ID}/responses`,
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('.forms-responses__list').exists()).toBe(true))
  return wrapper
}
const button = (wrapper: Wrapper, text: string) => {
  const found = wrapper
    .findAll('button')
    .find((b: { text: () => string }) => b.text() === text || b.text().startsWith(text))
  if (!found) throw new Error(`No button "${text}"`)
  return found
}
async function openFirst(wrapper: Wrapper) {
  await wrapper.find('.forms-responses__list button').trigger('click')
  await vi.waitFor(() => expect(wrapper.find('.forms-responses__detail').exists()).toBe(true))
}

describe('a form’s responses', () => {
  it('lists responses with their stage', async () => {
    const wrapper = await mount()
    const item = wrapper.find('.forms-responses__list li')
    expect(item.text()).toContain('Answer 1')
    expect(item.text()).toContain('New')
  })

  it('reads a response back against its version', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    const answers = wrapper.find('.forms-responses__answers').text()
    expect(answers).toContain('Community name')
    expect(answers).toContain('Sample Group')
    expect(answers).toContain('Are you 18 or over?')
    expect(answers).toContain('Yes')
    expect(wrapper.find('.forms-responses__detail').text()).toContain('test.person@example.com')
    expect(document.activeElement?.id).toBe('response-heading')
  })

  it('asks for a reason before a decision', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Accept').trigger('click')
    await flushPromises()
    expect(posts).toHaveLength(0)
    expect(wrapper.text()).toContain('Write a reason for the record first.')

    await wrapper.find('textarea').setValue('Made-up reason')
    await button(wrapper, 'Accept').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Moved to Accepted.'))
    expect(posts).toEqual([
      { path: 'move', body: { transition: 'accept', reason: 'Made-up reason' } },
    ])
    expect(wrapper.find('.forms-responses__detail').text()).toContain('Reason: Made-up reason')
  })

  it('asks for the passkey again before deleting', async () => {
    refusal = { status: 403, error: 'step_up_required' }
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Delete now').trigger('click')
    expect(posts).toHaveLength(0)
    await button(wrapper, 'Yes, delete them').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Deleting needs you to confirm it is you.'),
    )
    const link = wrapper.find('a[href^="/api/auth/sign-in?confirm=1"]')
    expect(link.attributes('href')).toContain(
      encodeURIComponent(`/admin/forms/${FORM_ID}/responses`),
    )
  })

  it('passes free text to safeguarding after a check', async () => {
    const wrapper = await mount()
    await openFirst(wrapper)
    await button(wrapper, 'Pass to safeguarding').trigger('click')
    expect(wrapper.text()).toContain("It can't be undone.")
    await button(wrapper, 'Yes, pass it on').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Passed to the safeguarding lead and deleted here.'),
    )
    expect(posts.map((p) => p.path)).toEqual(['safeguarding'])
    expect(wrapper.find('.forms-responses__detail').exists()).toBe(false)
  })
})
