import { describe, expect, it } from 'vitest'
import wranglerConfig from '../../../wrangler.jsonc?raw'
import previewMigrationsConfig from '../../../wrangler.preview-migrations.jsonc?raw'
import { originAllowed } from '../../../server/utils/forms/site-origin'
import { parseJsonc } from '../helpers/jsonc'

// The `platform` Worker's Previews serve every branch except `live`, with
// made-up data only (ADR-0001, #115). These checks keep live data and live
// logging settings out of them.

interface D1 {
  binding: string
  database_name: string
  database_id: string
}

interface Level {
  name?: string
  observability?: unknown
  logpush?: boolean
  triggers?: unknown
  vars?: Record<string, string>
  d1_databases?: D1[]
  kv_namespaces?: { binding: string; id: string }[]
  r2_buckets?: { binding: string; bucket_name: string; jurisdiction?: string }[]
  ratelimits?: { name: string; namespace_id: string }[]
  routes?: unknown[]
  send_email?: { name: string; allowed_sender_addresses?: string[] }[]
  previews?: Level
}

const config = parseJsonc(wranglerConfig) as Level & { env: Record<string, Level> }
const live = config.env.live!
const previews = live.previews!
const migrations = parseJsonc(previewMigrationsConfig) as { account_id: string; d1_databases: D1[] }

describe('Previews of the platform Worker', () => {
  it('belong to the platform Worker', () => {
    expect(live.name).toBe('platform')
    expect(previews).toBeDefined()
  })

  it('name no live database, namespace or bucket', () => {
    const liveIds = [
      ...(live.d1_databases ?? []).flatMap((d) => [d.database_name, d.database_id]),
      ...(live.kv_namespaces ?? []).map((k) => k.id),
      ...(live.r2_buckets ?? []).map((r) => r.bucket_name),
    ]
    expect(liveIds.length).toBeGreaterThan(0)
    const text = JSON.stringify(previews)
    for (const id of liveIds) expect(text).not.toContain(id)
    expect(text).not.toMatch(/kinmeet-live/)
  })

  it('bind every resource production binds, under the same names', () => {
    const names = (level: Level) => ({
      d1: (level.d1_databases ?? []).map((d) => d.binding).sort(),
      kv: (level.kv_namespaces ?? []).map((k) => k.binding).sort(),
      r2: (level.r2_buckets ?? []).map((r) => r.binding).sort(),
      ratelimits: (level.ratelimits ?? []).map((r) => r.name).sort(),
    })
    expect(names(previews)).toEqual(names(live))
  })

  it('keep R2 in the EU jurisdiction', () => {
    for (const bucket of previews.r2_buckets ?? []) expect(bucket.jurisdiction).toBe('eu')
  })

  it('never share rate-limit counters with production', () => {
    const liveIds = new Set((live.ratelimits ?? []).map((r) => r.namespace_id))
    for (const limiter of previews.ratelimits ?? []) {
      expect(liveIds.has(limiter.namespace_id)).toBe(false)
    }
  })

  it('log exactly as production does (P5)', () => {
    expect(previews.observability).toEqual(live.observability)
    expect(previews.logpush).toBe(false)
    expect(live.logpush).toBe(false)
  })

  it('never send email: only live has the send bindings (#232, #396, ADR-0006 capture)', () => {
    expect(previews.send_email).toBeUndefined()
    expect(config.send_email).toBeUndefined()
    expect(live.send_email).toEqual([
      { name: 'SIGN_IN_EMAIL', allowed_sender_addresses: [live.vars?.SIGN_IN_EMAIL_FROM] },
      { name: 'MAIL', allowed_sender_addresses: [live.vars?.HELLO_EMAIL_FROM] },
    ])
  })

  it('say they are a Preview', () => {
    expect(previews.vars?.KINMEET_ENV).toBe('preview')
    expect(live.vars?.KINMEET_ENV).toBe('live')
  })

  it('are migrated through a config that names the same database', () => {
    expect(migrations.account_id).toBe('0fa695ccf43f64b3eb9fae94520109b4')
    const [target] = migrations.d1_databases
    const [bound] = previews.d1_databases ?? []
    expect(migrations.d1_databases).toHaveLength(1)
    expect(target?.database_name).toBe(bound?.database_name)
    expect(target?.database_id).toBe(bound?.database_id)
  })

  it('accept forms only from their own site, and production only from its own', () => {
    expect(live.vars?.SITE_ORIGIN).toBe('https://kinmeet.org.uk')
    expect(previews.vars?.SITE_ORIGIN).toBe('https://*.preview.kinmeet.org.uk')
    const preview = {
      siteOrigin: previews.vars!.SITE_ORIGIN!,
      environment: previews.vars?.KINMEET_ENV,
    }
    const production = { siteOrigin: live.vars!.SITE_ORIGIN!, environment: live.vars?.KINMEET_ENV }
    // A Preview, and one deployment of it.
    expect(originAllowed('https://main.preview.kinmeet.org.uk', preview)).toBe(true)
    expect(originAllowed('https://6f0d92d3-main.preview.kinmeet.org.uk', preview)).toBe(true)
    expect(originAllowed('https://a8e7cc28.preview.kinmeet.org.uk', preview)).toBe(true)
    expect(originAllowed('https://kinmeet.org.uk', preview)).toBe(false)
    expect(originAllowed('https://preview.kinmeet.org.uk', preview)).toBe(false)
    expect(originAllowed('https://a.b.preview.kinmeet.org.uk', preview)).toBe(false)
    expect(originAllowed('https://main.preview.kinmeet.org.uk.example.org', preview)).toBe(false)
    expect(originAllowed('http://main.preview.kinmeet.org.uk', preview)).toBe(false)
    expect(originAllowed('https://kinmeet.org.uk', production)).toBe(true)
    expect(originAllowed('https://www.kinmeet.org.uk', production)).toBe(false)
    expect(originAllowed('https://main.preview.kinmeet.org.uk', production)).toBe(false)
    // The pattern is honoured only because KINMEET_ENV is `preview`.
    expect(
      originAllowed('https://main.preview.kinmeet.org.uk', {
        ...preview,
        environment: 'live',
      }),
    ).toBe(false)
  })

  it('serve production on kinmeet.org.uk and Previews only under preview.kinmeet.org.uk', () => {
    expect(live.routes).toEqual([
      { pattern: 'kinmeet.org.uk', custom_domain: true },
      {
        pattern: 'preview.kinmeet.org.uk',
        custom_domain: true,
        previews_enabled: true,
        enabled: false,
      },
    ])
  })
})
