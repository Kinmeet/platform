import { describe, expect, it } from 'vitest'
import {
  accessFor,
  freshPermissions,
  freshWindowFor,
  strictFreshPermissions,
  groupsWhere,
  knownRoles,
  mayInGroup,
  ownDataPermissions,
  permissions,
  permissionsFor,
  rolePermissions,
} from '../../../../shared/auth/permissions'
import { purposes } from '../../../../shared/privacy/purposes'
import { groupScopedRoles, managedOnly, p4Roles } from '../../../../shared/privacy/roles'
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

  it('let only the chair manage the apps people sign in to (#233)', () => {
    const managers = p4Roles.filter((role) => rolePermissions[role].includes('apps.manage'))
    expect(managers).toEqual(['chair'])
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

  it('need a fresh passkey for publishing, second approval, export, delete, safeguarding, the sensitive people actions and changing the public volunteer roles', () => {
    expect([...freshPermissions].sort()).toEqual(
      [
        'forms.approve_second',
        'forms.publish',
        'safeguarding.read',
        'submissions.delete',
        'submissions.export',
        // ADR-0016 "Who may do what" (#230).
        'people.suspend',
        'people.close',
        'roles.grant',
        'passkeys.reset',
        // Changes the public site's volunteer roles (ADR-0020).
        'volunteer_roles.publish',
      ].sort(),
    )
  })

  it('give the volunteer roles permissions to the secretary only (ADR-0020)', () => {
    const holders = (permission: (typeof permissions)[number]) =>
      p4Roles.filter((role) => rolePermissions[role].includes(permission))
    expect(holders('volunteer_roles.edit')).toEqual(['secretary'])
    expect(holders('volunteer_roles.publish')).toEqual(['secretary'])
  })

  it('keep five minutes for safeguarding, roles and passkey resets, and give the rest 30', () => {
    expect([...strictFreshPermissions].sort()).toEqual(
      ['passkeys.reset', 'roles.grant', 'safeguarding.read'].sort(),
    )
    for (const permission of strictFreshPermissions) {
      expect(freshPermissions.has(permission)).toBe(true)
      expect(freshWindowFor(permission)).toBe(5 * 60)
    }
    expect(freshWindowFor('forms.publish')).toBe(30 * 60)
    expect(freshWindowFor('forms.approve_second')).toBe(30 * 60)
    expect(freshWindowFor('submissions.export')).toBe(30 * 60)
  })

  it('give the people admin permissions only to the roles ADR-0016 names (#230)', () => {
    const holders = (permission: (typeof permissions)[number]) =>
      p4Roles.filter((role) => rolePermissions[role].includes(permission))
    expect(holders('people.invite')).toEqual(['secretary', 'trustee'])
    expect(holders('people.suspend')).toEqual(['safeguarding_lead'])
    expect(holders('people.close')).toEqual(['secretary', 'trustee'])
    expect(holders('roles.grant')).toEqual(['secretary', 'trustee'])
    expect(holders('groups.manage')).toEqual(['central_team', 'secretary'])
    expect(holders('passkeys.reset')).toEqual(['secretary', 'trustee'])
    // Reading the list goes no wider than the roles that act on people or groups.
    expect(holders('people.read')).toEqual([
      'central_team',
      'secretary',
      'safeguarding_lead',
      'trustee',
    ])
  })

  it('add up across roles, and ignore roles the platform does not know', () => {
    const roles = knownRoles(['chair', 'owner', 42, 'central_team'])
    expect(roles).toEqual(['central_team', 'chair'])
    expect([...permissionsFor(roles)].sort()).toEqual(
      [
        'apps.manage',
        'audit.read',
        'directory.read',
        'groups.manage',
        'people.read',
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

// The helper role and group-scoped grants (plan 5.4, #231). Made-up group ids.
describe('the helper role', () => {
  it('gives only the group’s upcoming meets and safety notes, own training and reporting', () => {
    expect([...rolePermissions.helper].sort()).toEqual(
      [
        'incidents.report',
        'meets.read_safety_notes',
        'meets.read_upcoming',
        'training.read_own',
      ].sort(),
    )
  })

  it('reads no one else’s data: no submissions, safeguarding, audit, forms or health', () => {
    const others = permissions.filter(
      (permission) =>
        permission.startsWith('submissions.') ||
        permission.startsWith('safeguarding.') ||
        permission.startsWith('forms.') ||
        permission === 'audit.read' ||
        permission === 'system.health',
    )
    for (const permission of others) expect(rolePermissions.helper).not.toContain(permission)
  })

  it('is the only role an own-email account may hold', () => {
    for (const role of p4Roles) expect(managedOnly(role)).toBe(role !== 'helper')
  })

  // An own-email account signs in by link, which is only as safe as their inbox (ADR-0016).
  it('never needs a fresh passkey, nor does any role an own-email account may hold', () => {
    for (const role of p4Roles.filter((held) => !managedOnly(held))) {
      for (const permission of rolePermissions[role]) {
        expect(freshPermissions.has(permission)).toBe(false)
      }
    }
  })

  it('acts in one local group, as organisers and group safeguarding contacts do', () => {
    expect([...groupScopedRoles].sort()).toEqual(
      ['group_safeguarding_contact', 'helper', 'organiser'].sort(),
    )
  })

  it('gives organisers and group safeguarding contacts at least what a helper has', () => {
    for (const role of ['organiser', 'group_safeguarding_contact'] as const) {
      for (const permission of rolePermissions.helper) {
        expect(rolePermissions[role]).toContain(permission)
      }
    }
  })
})

describe('group-scoped grants', () => {
  const LEEDS = 'group-sample-leeds'
  const YORK = 'group-sample-york'

  it('give nothing network-wide from a group role named without a group', () => {
    for (const role of groupScopedRoles) {
      expect(permissionsFor([role])).toEqual(new Set())
      const access = accessFor([{ role, groupId: null }])
      expect(access.permissions).toEqual(new Set())
      expect(access.inGroup.size).toBe(0)
    }
  })

  it('give a helper their group’s permissions in that group only, and own training anywhere', () => {
    const access = accessFor([{ role: 'helper', groupId: LEEDS }])
    expect([...access.permissions]).toEqual(['training.read_own'])
    expect(mayInGroup(access, 'meets.read_upcoming', LEEDS)).toBe(true)
    expect(mayInGroup(access, 'meets.read_safety_notes', LEEDS)).toBe(true)
    expect(mayInGroup(access, 'incidents.report', LEEDS)).toBe(true)
    expect(mayInGroup(access, 'training.read_own', YORK)).toBe(true)
    // Another group: nothing of that group's.
    expect(mayInGroup(access, 'meets.read_upcoming', YORK)).toBe(false)
    expect(mayInGroup(access, 'incidents.report', YORK)).toBe(false)
    // Nothing the role does not give, in any group.
    for (const permission of permissions) {
      if (rolePermissions.helper.includes(permission)) continue
      expect(mayInGroup(access, permission, LEEDS)).toBe(false)
    }
    expect(groupsWhere(access, 'meets.read_upcoming')).toEqual([LEEDS])
    expect(groupsWhere(access, 'submissions.read')).toEqual([])
  })

  it('keep only the own-data permissions network-wide', () => {
    expect([...ownDataPermissions]).toEqual(['training.read_own'])
  })

  it('add up across groups and network roles, and refuse a network role with a group', () => {
    const access = accessFor([
      { role: 'organiser', groupId: YORK },
      { role: 'helper', groupId: LEEDS },
      { role: 'central_team', groupId: null },
      // Grants never look like this (checkScope refuses it); it gives nothing if one does.
      { role: 'secretary', groupId: LEEDS },
    ])
    expect(groupsWhere(access, 'meets.read_upcoming')).toEqual([LEEDS, YORK].sort())
    expect(access.permissions.has('submissions.read')).toBe(true)
    expect(mayInGroup(access, 'submissions.read', LEEDS)).toBe(true)
    expect(access.permissions.has('forms.publish')).toBe(false)
    expect(mayInGroup(access, 'forms.publish', LEEDS)).toBe(false)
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
