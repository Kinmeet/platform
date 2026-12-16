import { describe, expect, it } from 'vitest'

// Wrangler applies every migration it has not applied yet, whatever its number, so a gap or a
// repeated number lets staging and live apply the same files in different orders and end with
// different schemas (Theo, #254). Each file's number must follow the one before it, and match the
// number its header gives, where it has one (Wrangler writes it; 0001 to 0011 were written before
// that and cannot change).
//
// The only gaps allowed are numbers the streams agreed to keep for a migration still open in a
// pull request, listed below with that pull request. A reserved number may only be taken by the
// file named here. A reservation fails once its date passes with the file still missing, so a
// forgotten one can't hide a real gap, and `requiredBy` names a later migration that must not be
// on `main` without it. Once the file is on `main`, delete its entry here.
interface Reservation {
  /** The file that will take the number. */
  file: string
  /** The pull request that adds it. */
  pr: number
  /** After this day (UTC) a missing file fails: land it, or agree a new date. */
  until: string
  /** A migration that depends on this one, so cannot land first. */
  requiredBy?: number
}
const reserved: Record<number, Reservation> = {
  // Stream 4's sealing of form data. 0017 to 0019 don't touch its tables.
  16: { file: '0016_seal_form_data.sql', pr: 269, until: '2027-01-31' },
  // Audit actions as rows (SRV-14), stacked on #269.
  24: { file: '0024_audit_actions.sql', pr: 352, until: '2027-01-31' },
  // A form's opening and closing times and its cap (SRV-06), stacked on #352.
  26: { file: '0026_form_window_audit.sql', pr: 355, until: '2027-01-31' },
}

// Numbers given up before they reached `main`, so no database ever recorded them. Never reuse one.
const retired: Record<number, string> = {
  // #254's editors table, moved to 0027 so its old `audit_log` rebuild could not run after 0023.
  14: '0027_forms_version_editors.sql',
}

const files = import.meta.glob<string>('../../../migrations/db/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const migrations = Object.entries(files)
  .map(([path, sql]) => ({ name: path.split('/').at(-1)!, sql }))
  .sort((a, b) => a.name.localeCompare(b.name))
const numberOf = (name: string) => Number(name.slice(0, 4))

describe('D1 migration numbers', () => {
  it('are four digits, a name in snake case and .sql', () => {
    for (const { name } of migrations) expect(name).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/)
  })

  it('run from 0001 with no number used twice and no gap but a reserved one', () => {
    const numbers = migrations.map(({ name }) => numberOf(name))
    expect(new Set(numbers).size, 'a number used twice').toBe(numbers.length)
    const missing: number[] = []
    for (let n = 1; n <= Math.max(...numbers); n++) if (!numbers.includes(n)) missing.push(n)
    expect(missing.filter((n) => !(n in reserved) && !(n in retired))).toEqual([])
    for (const n of Object.keys(retired))
      expect(numbers, `${n} is retired`).not.toContain(Number(n))
  })

  it('keep each reserved number for its own file, and not for ever', () => {
    const today = new Date().toISOString().slice(0, 10)
    const numbers = migrations.map(({ name }) => numberOf(name))
    for (const [key, { file, pr, until, requiredBy }] of Object.entries(reserved)) {
      const n = Number(key)
      expect(numberOf(file), `#${pr}`).toBe(n)
      const taken = migrations.find(({ name }) => numberOf(name) === n)
      if (taken) {
        expect(taken.name, `${n} is reserved for #${pr}`).toBe(file)
        continue
      }
      expect(today <= until, `${file} (#${pr}) was due by ${until}`).toBe(true)
      if (requiredBy !== undefined)
        expect(numbers.includes(requiredBy), `${requiredBy} needs ${file} (#${pr}) first`).toBe(
          false,
        )
    }
  })

  it('match the number in their own header', () => {
    const headed = migrations.filter(({ sql }) => sql.startsWith('-- Migration number:'))
    expect(headed.length).toBeGreaterThan(0)
    for (const { name, sql } of headed)
      expect(sql.split('\n')[0], name).toBe(`-- Migration number: ${name.slice(0, 4)}`)
  })
})

// Until #228 moves the rules out of its CHECK, every new audit action rebuilds `audit_log` from a
// copied list. Wrangler applies a migration staging or live hasn't recorded whatever its number,
// so a rebuild that copied an older list would drop actions a later migration added and the code
// still writes (Nadia, #254). Each rebuild's actions must include every earlier rebuild's.
describe('audit_log rebuilds', () => {
  const rebuilds = migrations
    .map(({ name, sql }) => {
      const table = /CREATE TABLE audit_log(?:_new)? \(([\s\S]*?)\n\)( STRICT)?;/.exec(sql)?.[1]
      const list = table && /action IN \(([\s\S]*?)\)/.exec(table)?.[1]
      return list ? { name, actions: [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!) } : null
    })
    .filter((r) => r !== null)

  it('are found', () => {
    expect(rebuilds.length).toBeGreaterThan(1)
  })

  it('never drop an action an earlier migration allowed', () => {
    for (let i = 1; i < rebuilds.length; i++) {
      const before = new Set(rebuilds.slice(0, i).flatMap((r) => r.actions))
      const now = new Set(rebuilds[i]!.actions)
      expect(
        [...before].filter((a) => !now.has(a)),
        rebuilds[i]!.name,
      ).toEqual([])
    }
  })
})
