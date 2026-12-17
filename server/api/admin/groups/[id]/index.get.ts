import { eq, inArray } from 'drizzle-orm'
import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { groupMembers, people } from '../../../../db/schema/identity'
import { boardApprovedRoles } from '../../../../../shared/auth/board-approval'
import { getGroup, nestingOf, rolesConferredBy } from '../../../../identity/groups'
import { requirePermission } from '../../../../utils/auth/actor'
import {
  audit,
  idParam,
  listGroups,
  peopleContext,
  summarise,
} from '../../../../utils/admin/people'

/**
 * One group: its members by community name, whether each manages it, the
 * roles being in it gives (#230), and the groups it sits inside and that sit
 * inside it (#395). Audited, since it lists people.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const actor = requirePermission(event, 'people.read')
  const id = idParam(event, 'id')
  const { store } = await peopleContext(event)
  const group = await getGroup(store, id)
  if (!group) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  await audit(store, actor, 'view_group', id)
  const members = await store.db
    .select({ personId: groupMembers.personId, role: groupMembers.role })
    .from(groupMembers)
    .where(eq(groupMembers.groupId, id))
  const roleOf = new Map(members.map((member) => [member.personId, member.role]))
  // D1 limits bound parameters per query, so look up in slices, as `summarise` does (Theo, #356).
  const ids = members.map((member) => member.personId)
  const rows: (typeof people.$inferSelect)[] = []
  for (let start = 0; start < ids.length; start += 50) {
    rows.push(
      ...(await store.db
        .select()
        .from(people)
        .where(inArray(people.id, ids.slice(start, start + 50)))),
    )
  }
  const summaries = await summarise(store, rows)
  const roles = await rolesConferredBy(store, id)
  const nesting = await nestingOf(store, id)
  const all = await listGroups(store)
  const named = (ids: string[]) =>
    all
      .filter((other) => ids.includes(other.id))
      .map((other) => ({ id: other.id, kind: other.kind, name: other.name }))
  return {
    ok: true,
    group: { id: group.id, kind: group.kind, slug: group.slug, name: group.name },
    roles,
    // Joining needs a recorded board decision, which this page can't take (F4).
    approvalRequired: roles.some((role) => boardApprovedRoles.has(role)),
    parents: named(nesting.parentIds),
    subgroups: named(nesting.childIds),
    members: summaries
      .map((person) => ({
        id: person.id,
        callName: person.callName,
        status: person.status,
        kind: person.kind,
        role: roleOf.get(person.id) ?? 'member',
      }))
      .sort((a, b) => a.callName.localeCompare(b.callName, 'en-GB')),
  }
})
