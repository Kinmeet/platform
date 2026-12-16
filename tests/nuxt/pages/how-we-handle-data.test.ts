import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { purposes } from '../../../shared/privacy/purposes'

// How we handle data (#302) is a 404 until it's published, so the end-to-end
// tests can't load it yet. This mounts it with the flag on and checks that it
// says exactly what the purposes registry says (plan 15.1).
const page = vi.hoisted(() => ({ path: '/how-we-handle-data', published: true }))
vi.mock('../../../shared/pages/data', () => ({ dataPage: page }))

// Whether the notice's page exists is decided when the routes load, so the
// shown case stands in for a published notice through `hasPage`.
const notice = vi.hoisted(() => ({ published: false }))
vi.mock('../../../shared/site-nav', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/site-nav')>()
  return {
    ...actual,
    hasPage: (path: string, routes?: Parameters<typeof actual.hasPage>[1]) =>
      (notice.published && path === '/privacy') || actual.hasPage(path, routes),
  }
})

const { default: DataPage } = await import('../../../app/pages/how-we-handle-data.vue')

let wrappers: { unmount: () => void }[] = []
afterEach(() => {
  notice.published = false
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
})

async function mount() {
  const wrapper = await mountSuspended(DataPage)
  wrappers.push(wrapper)
  return wrapper
}

function copy(key: string, params?: Record<string, string | number>): string {
  const text = useNuxtApp().$i18n.t(key, params ?? {})
  expect(text, `${key} is missing`).not.toBe(key)
  return text
}

describe('how we handle data', () => {
  it('has one main heading', async () => {
    const wrapper = await mount()
    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual([copy('data_page.title')])
  })

  it('has one row for each purpose in the registry, and no others', async () => {
    const wrapper = await mount()
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-purpose'))).toEqual(
      Object.keys(purposes),
    )
  })

  it.each(Object.entries(purposes))(
    'says how long %s is kept and who can read it, from the registry',
    async (id, purpose) => {
      const wrapper = await mount()
      const row = wrapper.find(`tbody tr[data-purpose="${id}"]`)
      expect(row.find('th').text()).toBe(copy(`privacy.why.${id}.what`))

      const retention: { base: string; months: number; backstop?: string } = purpose.retention
      const months = retention.months
      expect(row.findAll('[data-column="keep"] p').map((line) => line.text())).toEqual([
        copy(`data_page.keep.${retention.base}`, { months }),
        ...(retention.backstop ? [copy(`data_page.keep.${retention.backstop}`, { months })] : []),
        ...(id === 'trustee_application' ? [copy('privacy.keep.trustee_record')] : []),
        ...(id === 'volunteer_application' ? [copy('privacy.keep.volunteer_record')] : []),
      ])
      expect(row.find('[data-column="keep"]').text()).toContain(String(months))

      expect(row.findAll('[data-column="readers"] li').map((item) => item.text())).toEqual(
        purpose.readers.map((role) => copy(`data_page.readers.${role}`)),
      )
    },
  )

  // An application taken forward becomes part of the trustee record (P3), so the row must not
  // read as though every application is deleted.
  it('says a trustee application taken forward joins the trustee record', async () => {
    const wrapper = await mount()
    const keep = wrapper.find('tbody tr[data-purpose="trustee_application"] [data-column="keep"]')
    expect(keep.text()).toContain(copy('privacy.keep.trustee_record'))
  })

  // SG6: a message about someone at risk goes to the safeguarding lead and deputy only, and the
  // deletion job never touches the safeguarding store, so the page must say so.
  it('says messages about someone at risk go to the safeguarding lead and are not deleted automatically', async () => {
    const wrapper = await mount()
    expect(wrapper.find('[data-testid="data-safeguarding"]').text()).toBe(
      copy('data_page.safeguarding'),
    )
  })

  it('says the founder holds every role until there are trustees', async () => {
    const wrapper = await mount()
    expect(wrapper.text()).toContain(copy('data_page.founder_roles'))
  })

  it('leaves out the privacy notice link while the notice is unpublished', async () => {
    const wrapper = await mount()
    expect(wrapper.find('a[href="/privacy"]').exists()).toBe(false)
  })

  it('links to the privacy notice once the notice is published', async () => {
    notice.published = true
    const wrapper = await mount()
    const link = wrapper.find('a[href="/privacy"]')
    expect(link.exists()).toBe(true)
    expect(link.text()).toBe(copy('data_page.privacy_link'))
  })

  // A literal check, so a mistake shared by the page and the registry-driven
  // test above can't pass both.
  it('keeps a trustee application 6 months, with the trustee record line after', async () => {
    const wrapper = await mount()
    const lines = wrapper
      .findAll('tbody tr[data-purpose="trustee_application"] [data-column="keep"] p')
      .map((line) => line.text())
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('6 months')
    expect(lines[1]).toContain('6 months')
  })

  it('gives the table column and row headers', async () => {
    const wrapper = await mount()
    const rows = Object.keys(purposes).length
    expect(wrapper.findAll('thead th[scope="col"]')).toHaveLength(4)
    expect(wrapper.findAll('tbody th[scope="row"]')).toHaveLength(rows)
    expect(wrapper.find('table').attributes('aria-labelledby')).toBe('what-our-forms-collect')
    expect(wrapper.findAll('td[role="cell"]').every((cell) => cell.attributes('data-label'))).toBe(
      true,
    )
  })
})
