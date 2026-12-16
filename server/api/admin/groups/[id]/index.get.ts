import { eq, inArray } from 'drizzle-orm'
import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { groupMembers, people } from '../../../../db/schema/identity'
import { getGroup, rolesConferredBy } from '../../../../identity/groups'
import { requirePermission } from '../../../../utils/auth/actor'
import { audit, idParam, peopleContext, summarise } from '../../../../utils/admin/people'

/**
 * One group: its members by community name, whether each manages it, and
 * the roles being in it gives (#230). Audited, since it lists people.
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
  return {
    ok: true,
    group: { id: group.id, kind: group.kind, slug: group.slug, name: group.name },
    roles: await rolesConferredBy(store, id),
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
