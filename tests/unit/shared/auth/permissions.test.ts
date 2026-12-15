import { describe, expect, it } from 'vitest'
import {
  freshPermissions,
  knownRoles,
  permissions,
  permissionsFor,
  rolePermissions,
} from '../../../../shared/auth/permissions'
import { purposes } from '../../../../shared/privacy/purposes'
import { p4Roles } from '../../../../shared/privacy/roles'
import { authConfig, issuerAllowed } from '../../../../server/utils/auth/config'

// The P4 role map (plan 5.4, #174). These are the rules a change to the map
// has to argue with in review.
describe('role permissions', () => {
  it('cover every P4 role and name only known permissions', () => {
    expect(Object.keys(rolePermissions).sort()).toEqual([...p4Roles].sort())
    for (const granted of Object.values(rolePermissions)) {
      for (const permission of granted) expect(permissions).toContain(permission)
    }
  })

  it('let only the safeguarding lead and deputy read safeguarding (SG6)', () => {
    const readers = p4Roles.filter((role) => rolePermissions[role].includes('safeguarding.read'))
    expect(readers).toEqual(['safeguarding_lead'])
  })

  it('let whoever may approve a version read it first (SRV-02)', () => {
    for (const role of p4Roles)
      if (rolePermissions[role].includes('forms.approve_second'))
        expect(rolePermissions[role], role).toContain('forms.review')
  })

  it('let every reader a purpose names read responses (FE-03)', () => {
    for (const purpose of Object.values(purposes))
      for (const role of purpose.readers)
        expect(rolePermissions[role], `${role} reads ${purpose.p3Row}`).toContain(
          'submissions.read',
        )
  })

  it('let every reader of a purpose with free text pass a disclosure on (SG6)', () => {
    for (const purpose of Object.values(purposes))
      if (purpose.freeText)
        for (const role of purpose.readers)
          expect(rolePermissions[role], `${role} reads ${purpose.p3Row}`).toContain(
            'safeguarding.hand_over',
          )
  })

  it('give the developer no personal data', () => {
    expect(rolePermissions.developer).toEqual(['system.health'])
  })

  it('need a fresh passkey for publishing, second approval, export, delete and safeguarding', () => {
    expect([...freshPermissions].sort()).toEqual(
      [
        'forms.approve_second',
        'forms.publish',
        'safeguarding.read',
        'submissions.delete',
        'submissions.export',
      ].sort(),
    )
  })

  it('add up across roles, and ignore roles the platform does not know', () => {
    const roles = knownRoles(['chair', 'owner', 42, 'central_team'])
    expect(roles).toEqual(['central_team', 'chair'])
    expect([...permissionsFor(roles)].sort()).toEqual(
      ['audit.read', 'safeguarding.hand_over', 'submissions.move', 'submissions.read'].sort(),
    )
    expect(knownRoles('secretary')).toEqual([])
  })

  it('take the hyphenated keys Kinmeet mail uses by default (#186)', () => {
    expect(
      knownRoles(['central-team', 'group-safeguarding-contact', 'safeguarding-lead', 'chair']),
    ).toEqual(['group_safeguarding_contact', 'central_team', 'safeguarding_lead', 'chair'])
    expect(knownRoles(['central-team', 'central_team'])).toEqual(['central_team'])
    // Only the separator differs: anything else still has to match exactly.
    expect(knownRoles(['Central-Team', 'central--team', 'central team', '-chair'])).toEqual([])
  })
})

describe('sign-in settings', () => {
  const env = {
    OIDC_ISSUER: 'https://mail.example.org',
    OIDC_CLIENT_ID: 'test-client',
    OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_ADDRESS_DOMAIN: 'example.org',
    AUTH_SECRET: 'a'.repeat(32),
  }

  it('accept a complete configuration', () => {
    expect(authConfig(env)).not.toBeNull()
  })

  it.each([
    ['no client id', { OIDC_CLIENT_ID: '' }],
    ['no client secret', { OIDC_CLIENT_SECRET: undefined }],
    ['a short AUTH_SECRET', { AUTH_SECRET: 'a'.repeat(31) }],
    ['a plain-http issuer', { OIDC_ISSUER: 'http://mail.example.org' }],
    ['an issuer with a path ending in a slash', { OIDC_ISSUER: 'https://mail.example.org/' }],
    ['no address domain', { OIDC_ADDRESS_DOMAIN: '' }],
  ])('fail closed with %s', (_name, change) => {
    expect(authConfig({ ...env, ...change })).toBeNull()
  })

  it('allow plain http on localhost for local runs only', () => {
    expect(issuerAllowed('http://localhost:8787', 'local')).toBe(true)
    expect(issuerAllowed('http://localhost:8787', 'staging')).toBe(false)
  })
})
