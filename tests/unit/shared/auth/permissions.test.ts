import { describe, expect, it } from 'vitest'
import {
  freshPermissions,
  knownRoles,
  permissions,
  permissionsFor,
  rolePermissions,
} from '../../../../shared/auth/permissions'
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

  it('give the developer no personal data', () => {
    expect(rolePermissions.developer).toEqual(['system.health'])
  })

  it('let only network-wide roles see the directory (#234)', () => {
    const readers = p4Roles.filter((role) => rolePermissions[role].includes('directory.read'))
    // Not the developer (plan 5.6), not helpers, who read no one else's data (plan 5.4, #231),
    // and not the group roles, which act in their own group only (ADR-0016; Ezra, #334).
    const excluded: readonly string[] = [
      'developer',
      'helper',
      'organiser',
      'group_safeguarding_contact',
    ]
    expect(readers).toEqual(p4Roles.filter((role) => !excluded.includes(role)))
    expect(freshPermissions.has('directory.read')).toBe(false)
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
      [
        'audit.read',
        'directory.read',
        'safeguarding.hand_over',
        'submissions.move',
        'submissions.read',
      ].sort(),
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
