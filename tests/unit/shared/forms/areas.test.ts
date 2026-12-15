import { describe, expect, it } from 'vitest'
import messages from '../../../../i18n/locales/en-GB.json'
import {
  applicationPurposes,
  areaOf,
  areaPaths,
  backToArea,
  formAreas,
} from '../../../../shared/forms/areas'
import { purposes, type PurposeId } from '../../../../shared/privacy/purposes'

// Which admin area each purpose's forms live in (#321).
describe('form areas', () => {
  it('puts say hello in its own area, and the trustee application with the applications', () => {
    expect(areaOf('say_hello')).toBe('hello')
    expect(areaOf('trustee_application')).toBe('applications')
  })

  it('gives no area to a purpose outside the reviewed list, even one that looks like an application', () => {
    expect(areaOf('sample_application')).toBeNull()
    expect(areaOf('mailing_list')).toBeNull()
    expect(areaOf('')).toBeNull()
    expect(areaOf(null)).toBeNull()
    expect(areaOf(undefined)).toBeNull()
    expect(areaOf('constructor')).toBeNull()
  })

  it('gives every reviewed purpose an area, from the kind it declares', () => {
    for (const id of Object.keys(purposes) as PurposeId[]) {
      const area = areaOf(id)
      expect(area, id).not.toBeNull()
      expect(area === 'applications', id).toBe(purposes[id].kind === 'application')
    }
  })

  it('offers only application purposes for a new application form', () => {
    const expected = (Object.keys(purposes) as PurposeId[]).filter(
      (id) => purposes[id].kind === 'application',
    )
    expect(expected.length).toBeGreaterThan(0)
    expect(applicationPurposes).toEqual(expected)
  })

  it('has a page for each area', () => {
    expect(Object.keys(areaPaths).sort()).toEqual([...formAreas].sort())
  })

  it('goes back to the area of the live version first, then of the draft', () => {
    const versions = (live: string | null, working: string | null) => ({
      live: live === null ? null : { settings: { purpose: live } },
      working: working === null ? null : { settings: { purpose: working } },
    })
    expect(backToArea(versions('say_hello', 'trustee_application')).to).toBe('/admin/hello')
    expect(backToArea(versions(null, 'trustee_application')).to).toBe('/admin/applications')
    expect(backToArea(versions('trustee_application', null))).toEqual({
      to: '/admin/applications',
      label: 'admin.areas.back.applications',
    })
  })

  it('goes back to the admin home before the form has loaded, or when it has no area', () => {
    expect(backToArea(null)).toEqual({ to: '/admin', label: 'admin.areas.back.home' })
    expect(backToArea({ live: { settings: { purpose: 'unknown_purpose' } } }).to).toBe('/admin')
  })

  it('has words for every way back', () => {
    const back = messages.admin.areas.back as Record<string, string>
    for (const label of [...formAreas, 'home']) expect(back[label], label).toBeTruthy()
  })
})
