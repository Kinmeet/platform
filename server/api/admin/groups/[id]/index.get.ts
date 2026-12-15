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
  const { store, db } = await peopleContext(event)
  const group = await getGroup(store, id)
  if (!group) {
    setResponseStatus(event, 404)
    return { ok: false, error: 'not_found' }
  }
  await audit(db, actor, 'view_group', id)
  const members = await store.db
    .select({ personId: groupMembers.personId, role: groupMembers.role })
    .from(groupMembers)
    .where(eq(groupMembers.groupId, id))
  const roleOf = new Map(members.map((member) => [member.personId, member.role]))
  const rows =
    members.length === 0
      ? []
      : await store.db
          .select()
          .from(people)
          .where(
            inArray(
              people.id,
              members.map((member) => member.personId),
            ),
          )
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
