import { describe, expect, it } from 'vitest'
import { permissions, rolePermissions, type Permission } from '../../../../shared/auth/permissions'

// Every API route checks who is asking, and every permission a role is given opens something
// (#122, #165, M0 audit FE-03). Both read the routes' source, so a new route or a new grant is
// caught here rather than in review.
const sources = import.meta.glob<string>('../../../../server/api/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const route = (path: string) => path.replace('../../../../', '')
const routes = Object.entries(sources).map(([path, source]) => ({
  path: route(path),
  // Comments may name a check without making it.
  code: source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''),
}))
const adminRoutes = routes.filter((r) => r.path.startsWith('server/api/admin/'))

/**
 * Wrappers that check one fixed permission with `requirePermission` before anything else, each
 * with the file it lives in. `leadView` is the safeguarding lead's view (#93). The test below
 * checks that each still makes that call.
 */
const WRAPPERS: Record<string, { permission: Permission; file: string }> = {
  leadView: { permission: 'safeguarding.read', file: 'server/safeguarding/view.ts' },
}
const wrapperSources = import.meta.glob<string>('../../../../server/safeguarding/view.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/**
 * The calls that check the signed-in person on the server. Each refuses with 401 or 403 before
 * the route does anything else. `readableForm` (server/forms/access.ts) calls `requirePermission`
 * and then checks the form's readers. Add a wrapper here only if it does the same.
 */
const GUARDS = [
  'requireActor',
  'requirePermission',
  'requireAnyPermission',
  'requireGroupPermission',
  'readableForm',
  ...Object.keys(WRAPPERS),
]

/** Routes for people who are not signed in, each with its own checks. */
const PUBLIC_ROUTES = [
  // Signing in and out (#174): the flow is checked by state, nonce and origin.
  'server/api/auth/callback.get.ts',
  'server/api/auth/sign-in.get.ts',
  'server/api/auth/sign-out.post.ts',
  // Email-link sign-in for own-email helpers (#333, ADR-0016): `defineEmailLinkRoute` caps the
  // body and checks the origin, both are rate limited, and the link is used once.
  'server/api/auth/email-link/request.post.ts',
  'server/api/auth/email-link/sign-in.post.ts',
  // Passkey ceremonies (#232, ADR-0016): `definePasskeyRoute` caps the body and checks the origin,
  // the start routes are rate limited, and step-up and switch-over check the session themselves.
  'server/api/auth/passkey/enrol/check.post.ts',
  'server/api/auth/passkey/enrol/finish.post.ts',
  'server/api/auth/passkey/enrol/start.post.ts',
  'server/api/auth/passkey/sign-in/finish.post.ts',
  'server/api/auth/passkey/sign-in/start.post.ts',
  'server/api/auth/passkey/step-up/finish.post.ts',
  'server/api/auth/passkey/step-up/start.post.ts',
  'server/api/auth/passkey/switch-over/finish.post.ts',
  'server/api/auth/passkey/switch-over/start.post.ts',
  // Public forms (#173): Turnstile, rate limits and the origin checks in server/forms/submit.ts.
  'server/api/f/[slug].get.ts',
  'server/api/f/[slug].post.ts',
  // Volunteer roles (ADR-0020): read only, and only the listed and open roles' words.
  'server/api/roles/index.get.ts',
  'server/api/roles/[slug].get.ts',
]

/**
 * Permissions a role holds that no route checks yet, each with the issue that will route it.
 * Remove one from here when its route lands; the test below fails until you do.
 */
const NOT_YET_ROUTED: Partial<Record<Permission, string>> = {
  // TODO(#239): P4 gives the safeguarding lead and the chair the audit log; no screen yet.
  'audit.read': '#239',
  // TODO(#240): the developer's health screen (plan 5.6), with no personal data; not built yet.
  'system.health': '#240',
  // TODO(#349): the helper and group permissions from #328 (#231), for the M2a portal.
  'meets.read_upcoming': '#349',
  'meets.read_safety_notes': '#349',
  'incidents.report': '#349',
  'training.read_own': '#349',
}

describe('API route guards', () => {
  it('finds the routes', () => {
    expect(adminRoutes.length).toBeGreaterThan(10)
  })

  it.each(adminRoutes.map((r) => [r.path, r.code]))(
    '%s checks the signed-in person',
    (_path, code) => {
      const calls = GUARDS.filter((guard) => new RegExp(`\\b${guard}\\(`).test(code))
      expect(calls, 'call one of the guards in GUARDS').not.toEqual([])
    },
  )

  it('has no route outside /api/admin that is not on the public list', () => {
    const others = routes.filter((r) => !r.path.startsWith('server/api/admin/')).map((r) => r.path)
    expect(others.sort()).toEqual([...PUBLIC_ROUTES].sort())
  })
})

/**
 * Whether the code checks the permission in a guard call, not merely names it (a flag for the
 * screen such as `actor.permissions.has(...)` opens nothing; Kit, #254).
 */
function guards(code: string, permission: string): boolean {
  const quoted = `'${permission.replaceAll('.', '\\.')}'`
  const wrapped = Object.entries(WRAPPERS).some(
    ([name, w]) =>
      w.permission === permission && new RegExp(`\\b${name}\\(\\s*event\\b`).test(code),
  )
  return (
    wrapped ||
    new RegExp(
      `\\b(requirePermission|requireGroupPermission|readableForm)\\(\\s*event,\\s*${quoted}`,
    ).test(code) ||
    new RegExp(`\\brequireAnyPermission\\(\\s*event,\\s*\\[[^\\]]*${quoted}`).test(code)
  )
}

describe('guard calls', () => {
  it.each(Object.entries(WRAPPERS))(
    '%s checks its permission first',
    (name, { permission, file }) => {
      const source = wrapperSources[`../../../../${file}`]
      expect(source, file).toBeDefined()
      const body = source!.slice(source!.indexOf(`function ${name}(`))
      expect(body.indexOf(`function ${name}(`)).toBe(0)
      expect(
        new RegExp(
          `^[^]*?\\{[^{}]*?requirePermission\\(\\s*event,\\s*'${permission.replaceAll('.', '\\.')}'\\)`,
        ).test(body),
        `${name} calls requirePermission(event, '${permission}') before anything else`,
      ).toBe(true)
    },
  )

  it('count a permission checked by a guard', () => {
    expect(guards(`requirePermission(event, 'forms.edit')`, 'forms.edit')).toBe(true)
    expect(
      guards(`requireGroupPermission(event, 'incidents.report', groupId)`, 'incidents.report'),
    ).toBe(true)
    expect(guards(`readableForm(\n    event,\n    'submissions.read')`, 'submissions.read')).toBe(
      true,
    )
    expect(
      guards(
        `requireAnyPermission(event, [\n  'forms.edit',\n  'forms.review',\n])`,
        'forms.review',
      ),
    ).toBe(true)
  })

  it('do not count a permission only named', () => {
    expect(guards(`actor.permissions.has('forms.publish')`, 'forms.publish')).toBe(false)
    expect(guards(`const p = 'forms.publish'`, 'forms.publish')).toBe(false)
    expect(
      guards(`requirePermission(event, 'forms.edit') // 'forms.publish'`, 'forms.publish'),
    ).toBe(false)
    expect(guards(`requirePermission(event, 'formsXedit')`, 'forms.edit')).toBe(false)
  })
})

describe('role permissions', () => {
  const granted = new Set(Object.values(rolePermissions).flat())
  const checked = (permission: Permission) => adminRoutes.some((r) => guards(r.code, permission))

  it.each([...granted].map((p) => [p]))('%s is checked by a route, or waits on an issue', (p) => {
    expect(checked(p) || p in NOT_YET_ROUTED, `no route checks ${p}`).toBe(true)
  })

  it('keeps the waiting list to permissions that are granted and still unrouted', () => {
    for (const p of Object.keys(NOT_YET_ROUTED) as Permission[]) {
      expect(granted.has(p), `${p} is not granted to anyone`).toBe(true)
      expect(checked(p), `${p} is routed now: take it off NOT_YET_ROUTED`).toBe(false)
    }
  })

  it('grants nothing that is not a known permission', () => {
    for (const p of granted) expect(permissions).toContain(p)
  })
})
