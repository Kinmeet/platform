import { flushPromises } from '@vue/test-utils'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { clearNuxtData } from '#imports'
import { defineEventHandler, readBody } from 'h3'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Person from '../../../app/pages/admin/people/[id].vue'
import NewPerson from '../../../app/pages/admin/people/new.vue'

// One person's slide-over and adding a person, against made-up routes: the checks before ending
// a role or suspending (D26), what making a new passkey link does (D27) and the link that only
// Done puts away (D25). Made-up names and an obviously fake link only.
const ID = '00000000-0000-4000-8000-0000000e0101'
const ROLE = '00000000-0000-4000-8000-0000000e0201'
const LINK = 'https://example.org/passkey/enrol#made-up-token-for-a-test'

let passkey: boolean
let posted: { path: string; body: unknown }[]
let wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  clearNuxtData(`admin:person:${ID}`)
  clearNuxtData('admin:me')
  passkey = false
  posted = []
})
afterEach(async () => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  await flushPromises()
})

registerEndpoint('/api/admin/me', {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    address: 'test.admin@example.org',
    permissions: [
      'people.read',
      'people.invite',
      'roles.grant',
      'passkeys.reset',
      'people.suspend',
    ],
  })),
})
registerEndpoint(`/api/admin/people/${ID}`, {
  method: 'GET',
  handler: defineEventHandler(() => ({
    ok: true,
    person: {
      id: ID,
      kind: 'managed',
      callName: 'Test Rowan',
      mailbox: 'test.rowan',
      status: 'active',
      createdAt: 1_798_000_000,
      lastSignInAt: null,
      roles: [{ id: ROLE, role: 'secretary', groupId: null, approvalRef: null }],
      groups: [],
    },
    passkey,
    groups: [],
  })),
})
for (const path of ['enrolment-link', `roles/${ROLE}/end`, 'suspend'])
  registerEndpoint(`/api/admin/people/${ID}/${path}`, {
    method: 'POST',
    handler: defineEventHandler(async (event) => {
      posted.push({ path, body: await readBody(event).catch(() => undefined) })
      return path === 'enrolment-link'
        ? { ok: true, link: { url: LINK, expiresAt: 1_798_100_000 } }
        : { ok: true }
    }),
  })
registerEndpoint('/api/admin/people', {
  method: 'POST',
  handler: defineEventHandler(() => ({
    ok: true,
    id: ID,
    link: { url: LINK, expiresAt: 1_798_100_000 },
  })),
})

async function mount(component: typeof Person, route: string) {
  const wrapper = await mountSuspended(component, { route, attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]')
const dialogs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))
const button = (root: ParentNode, words: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    (b) => b.textContent?.trim() === words,
  )
const escape = () =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  )

async function expectNoAxeViolations(element: Element) {
  const results = await axe.run(element, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  })
  expect(results.violations.map((v) => ({ rule: v.id, targets: v.nodes.length }))).toEqual([])
}

describe("a person's panel", () => {
  it('asks before ending a role, with keeping it focused, and ends it once confirmed (D26)', async () => {
    await mount(Person, `/admin/people/${ID}`)
    await vi.waitFor(() => expect(button(panel()!, 'End this role')).toBeTruthy())
    // The name starts with the words on the button (WCAG 2.5.3).
    expect(button(panel()!, 'End this role')!.getAttribute('aria-label')).toBe(
      'End this role: Secretary',
    )
    button(panel()!, 'End this role')!.click()
    await vi.waitFor(() => expect(dialogs()).toHaveLength(2))
    const ask = dialogs().at(-1)!
    expect(ask.textContent).toContain('End Secretary for Test Rowan?')
    expect(ask.textContent).toContain(
      'They lose what this role lets them see and do straight away.',
    )
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent?.trim()).toBe('Keep the role'),
    )
    expect(posted).toEqual([])
    await expectNoAxeViolations(ask)
    // While it fades out it still asks about the role, never about suspending (Theo, #434).
    const words: string[] = []
    const watcher = new MutationObserver(() => words.push(ask.textContent ?? ''))
    watcher.observe(ask, { subtree: true, childList: true, characterData: true })
    button(ask, 'End the role')!.click()
    words.push(ask.textContent ?? '')
    await vi.waitFor(() => expect(posted.map((p) => p.path)).toEqual([`roles/${ROLE}/end`]))
    watcher.disconnect()
    expect(words.filter((text) => text.includes('Suspend'))).toEqual([])
  })

  it('keeps the role when the check is closed', async () => {
    await mount(Person, `/admin/people/${ID}`)
    await vi.waitFor(() => expect(button(panel()!, 'End this role')).toBeTruthy())
    button(panel()!, 'End this role')!.click()
    await vi.waitFor(() => expect(dialogs()).toHaveLength(2))
    const ask = dialogs().at(-1)!
    button(ask, 'Keep the role')!.click()
    expect(ask.textContent).not.toContain('Suspend')
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1))
    await flushPromises()
    expect(posted).toEqual([])
    // Focus goes back to the button that asked (Robin, #434).
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe('End this role: Secretary'),
    )
  })

  it('asks before suspending, saying what happens (D26)', async () => {
    await mount(Person, `/admin/people/${ID}`)
    await vi.waitFor(() => expect(button(panel()!, 'Suspend this person')).toBeTruthy())
    button(panel()!, 'Suspend this person')!.click()
    await vi.waitFor(() => expect(dialogs()).toHaveLength(2))
    const ask = dialogs().at(-1)!
    expect(ask.textContent).toContain('Suspend Test Rowan?')
    expect(ask.textContent).toContain('signed out everywhere at once')
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent?.trim()).toBe('Keep their access'),
    )
    expect(posted).toEqual([])
    button(ask, 'Suspend them')!.click()
    await vi.waitFor(() => expect(posted.map((p) => p.path)).toEqual(['suspend']))
  })

  it('says before making a link that any earlier one stops working (D27)', async () => {
    passkey = true
    await mount(Person, `/admin/people/${ID}`)
    await vi.waitFor(() => expect(button(panel()!, 'Make a new passkey link')).toBeTruthy())
    const make = button(panel()!, 'Make a new passkey link')!
    const help = document.getElementById(make.getAttribute('aria-describedby')!)
    expect(help?.textContent).toContain('Making a new link stops any earlier link working.')
    expect(help?.textContent).toContain(
      "their old passkeys stop working and they're signed out everywhere",
    )
  })

  it('keeps a new passkey link on screen until Done (D25)', async () => {
    await mount(Person, `/admin/people/${ID}`)
    await vi.waitFor(() => expect(button(panel()!, 'Make a new passkey link')).toBeTruthy())
    button(panel()!, 'Make a new passkey link')!.click()
    await vi.waitFor(() =>
      expect(panel()!.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK),
    )
    // No close button while the link shows, and Escape leaves it open.
    expect(panel()!.querySelector('[data-slot="close"]')).toBeNull()
    escape()
    await flushPromises()
    expect(panel()!.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK)
    await expectNoAxeViolations(panel()!)
    button(panel()!, 'Done')!.click()
    await vi.waitFor(() => expect(panel()!.querySelector('input[readonly]')).toBeNull())
    expect(panel()!.querySelector('[data-slot="close"]')).not.toBeNull()
    // Focus goes back to the button that made the link, and nothing still says the link is
    // below (Robin, #434).
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent?.trim()).toBe('Make a new passkey link'),
    )
    expect(panel()!.textContent).not.toContain('ready below')
  })
})

describe('adding a person', () => {
  it('keeps their passkey link on screen until Done, then offers the ways on (D25)', async () => {
    await mount(NewPerson, '/admin/people/new')
    const form = panel()!
    const name = form.querySelector<HTMLInputElement>('input[name="callName"], input')!
    name.value = 'Test Rowan'
    name.dispatchEvent(new Event('input'))
    await flushPromises()
    button(form, 'Add this person')!.click()
    await vi.waitFor(() =>
      expect(panel()!.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK),
    )
    expect(panel()!.querySelector('[data-slot="close"]')).toBeNull()
    expect(panel()!.textContent).not.toContain('Add another person')
    escape()
    await flushPromises()
    expect(panel()!.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK)
    button(panel()!, 'Done')!.click()
    await vi.waitFor(() => expect(panel()!.querySelector('input[readonly]')).toBeNull())
    expect(panel()!.textContent).toContain('Add another person')
    expect(panel()!.textContent).not.toContain('once email sign-in is ready')
  })
})
