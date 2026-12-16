// Seeds the signed-in end-to-end Worker's local D1 with a made-up directory (#234): a few active
// volunteers, one suspended, a team with a role and a local group nested inside it, so the
// directory pages have something to show. Names are sealed with the made-up E2E_DATA_KEY, as the
// Worker would seal them. Run by playwright.config.ts after seed-admin.ts, local only. Prints the
// SQL.
import { blindIndex } from '../../server/crypto/blind-index'
import { dataKeyringFromEnv, seal } from '../../server/crypto/envelope'
import { E2E_DATA_KEY, SIGNED_IN_VARS } from './signed-in'

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`
const now = Math.floor(Date.now() / 1000)
const YEAR = 365 * 24 * 60 * 60
const ring = await dataKeyringFromEnv({ DATA_KEY: E2E_DATA_KEY })
if (!ring) throw new Error('the made-up data key was refused')

const TEAM = '00000000-0000-4000-8000-0000000d0001'
const GROUP = '00000000-0000-4000-8000-0000000d0002'
const people: [id: string, mailbox: string, name: string, status: 'active' | 'suspended'][] = [
  ['00000000-0000-4000-8000-0000000d0101', 'test.ash', 'Test Ash', 'active'],
  ['00000000-0000-4000-8000-0000000d0102', 'test.birch', 'Test Birch', 'active'],
  ['00000000-0000-4000-8000-0000000d0103', 'test.suspended', 'Test Suspended', 'suspended'],
]

const lines: string[] = [
  `INSERT INTO groups (id, kind, slug, name, created_at, created_by)
   VALUES (${quote(TEAM)}, 'team', 'group-volunteers', 'All group volunteers', ${now}, 'e2e-seed');`,
  `INSERT INTO groups (id, kind, slug, name, created_at, created_by)
   VALUES (${quote(GROUP)}, 'local_group', 'sample', 'Sample Group', ${now}, 'e2e-seed');`,
  `INSERT INTO group_subgroups (parent_id, child_id, added_at, added_by)
   VALUES (${quote(TEAM)}, ${quote(GROUP)}, ${now}, 'e2e-seed');`,
  `INSERT INTO role_assignments (id, team_id, role, starts_at, granted_by)
   VALUES ('00000000-0000-4000-8000-0000000d0201', ${quote(TEAM)}, 'central_team', ${now - 60},
     'e2e-seed');`,
]
for (const [id, mailbox, name, status] of people) {
  const address = `${mailbox}@example.org`
  lines.push(
    `INSERT INTO people (id, kind, call_name_sealed, login_email_sealed, login_email_bidx,
       mailbox_local, status, created_at, created_by, last_sign_in_at, suspended_at, delete_after)
     VALUES (${quote(id)}, 'managed',
       ${quote(await seal(ring, { table: 'people', id, column: 'call_name' }, name))},
       ${quote(await seal(ring, { table: 'people', id, column: 'login_email' }, address))},
       ${quote(await blindIndex(SIGNED_IN_VARS.BLIND_INDEX_KEY!, 'login_email', address))},
       ${quote(mailbox)}, ${quote(status)}, ${now}, 'e2e-seed', ${now},
       ${status === 'suspended' ? now : 'NULL'}, ${now + YEAR});`,
    `INSERT INTO group_members (group_id, person_id, role, added_at, added_by)
     VALUES (${quote(GROUP)}, ${quote(id)}, ${mailbox === 'test.ash' ? "'manager'" : "'member'"},
       ${now}, 'e2e-seed');`,
  )
}
process.stdout.write(lines.join('\n') + '\n')
