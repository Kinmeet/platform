// Shapes the groups admin reads from the server (#395).

/** One group or team as the list gives it: counts, never people. */
export interface GroupOverview {
  id: string
  kind: 'local_group' | 'team'
  slug: string
  name: string
  parentIds: string[]
  memberCount: number
  managerCount: number
}

/** Someone in a group, by community name. */
export interface GroupMember {
  id: string
  callName: string
  status: 'invited' | 'active' | 'suspended' | 'closed'
  kind: 'managed' | 'own_email'
  role: 'member' | 'manager'
}

/** A group named beside another: one it sits inside, or one inside it. */
export interface GroupLink {
  id: string
  kind: 'local_group' | 'team'
  name: string
}

/** One group, as its own page reads it. */
export interface GroupDetail {
  ok: true
  group: { id: string; kind: 'local_group' | 'team'; slug: string; name: string }
  roles: string[]
  approvalRequired: boolean
  parents: GroupLink[]
  subgroups: GroupLink[]
  members: GroupMember[]
}

/** Up to two letters for a person's round badge, from their community name. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]?.toLocaleUpperCase('en-GB') ?? '')
    .join('')
}

/** A short name made from a group's name, as the person types it: they can change it. */
export function slugFrom(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}
