/**
 * Reporting lines in the volunteer directory, worked out from what the directory already holds:
 * who manages each group and how groups sit inside one another. Nothing new is stored.
 *
 * The rule, in words:
 * - A member of a group reports to the people who manage that group.
 * - If nobody manages it, they report to whoever manages the nearest group it sits inside.
 * - Someone who manages a group reports to whoever manages the nearest group above it.
 * - Someone with nobody above them is at the top, which the org chart shows under the Board.
 *
 * Pure, so the directory page and the org chart share it and it can be tested on its own.
 */

/** A group, as much of it as the rule needs. */
export interface ReportingGroup {
  id: string
  managers: readonly { id: string }[]
  /** Groups this one sits directly inside. */
  parents: readonly { id: string }[]
}

/** A person, as much of them as the rule needs. */
export interface ReportingPerson {
  id: string
  /** The groups they were added to directly, and whether they manage each. */
  groups: readonly { id: string; member: 'member' | 'manager' }[]
}

/** One person someone reports to, and the group without a manager they reached them through. */
export interface ReportsTo {
  managerId: string
  /** Set when the person's own group has nobody managing it, so the line skips up past it. */
  viaGroupId: string | null
}

export interface ReportingLines {
  /** Who each person reports to, nearest first; empty at the top. */
  reportsTo: Map<string, ReportsTo[]>
  /** Who reports to each person, in the order the people were given. */
  reportsFrom: Map<string, string[]>
  /** The line from a person up to the top, the person first. Follows the first manager each time. */
  lineUp(personId: string): string[]
  /**
   * Who looks after a group's members while nobody manages it: the managers of the nearest group
   * above it that has any. Empty at the top.
   */
  managersAbove(groupId: string): string[]
}

export function reportingLines(
  people: readonly ReportingPerson[],
  groups: readonly ReportingGroup[],
): ReportingLines {
  const groupById = new Map(groups.map((group) => [group.id, group]))

  /**
   * The managers of the nearest group, from `start` upwards, that has any besides `self`,
   * level by level, so a group inside two others asks both before going higher.
   */
  function nearestManagers(start: readonly string[], self: string): string[] {
    const seen = new Set<string>(start)
    let level = [...start]
    while (level.length > 0) {
      const found = new Set<string>()
      for (const id of level)
        for (const manager of groupById.get(id)?.managers ?? [])
          if (manager.id !== self) found.add(manager.id)
      if (found.size > 0) return [...found]
      const next: string[] = []
      for (const id of level)
        for (const parent of groupById.get(id)?.parents ?? [])
          if (!seen.has(parent.id)) {
            seen.add(parent.id)
            next.push(parent.id)
          }
      level = next
    }
    return []
  }

  const reportsTo = new Map<string, ReportsTo[]>()
  for (const person of people) {
    const lines: ReportsTo[] = []
    const add = (managerId: string, viaGroupId: string | null) => {
      if (!lines.some((line) => line.managerId === managerId)) lines.push({ managerId, viaGroupId })
    }
    for (const membership of person.groups) {
      const group = groupById.get(membership.id)
      if (!group) continue
      if (membership.member === 'manager') {
        for (const id of nearestManagers(
          group.parents.map((parent) => parent.id),
          person.id,
        ))
          add(id, null)
        continue
      }
      const own = group.managers.filter((manager) => manager.id !== person.id)
      if (own.length > 0) for (const manager of own) add(manager.id, null)
      else
        for (const id of nearestManagers(
          group.parents.map((parent) => parent.id),
          person.id,
        ))
          add(id, group.id)
    }
    reportsTo.set(person.id, lines)
  }

  const reportsFrom = new Map<string, string[]>(people.map((person) => [person.id, []]))
  for (const person of people)
    for (const { managerId } of reportsTo.get(person.id) ?? [])
      reportsFrom.get(managerId)?.push(person.id)

  function lineUp(personId: string): string[] {
    const line = [personId]
    const seen = new Set(line)
    let next = reportsTo.get(personId)?.[0]?.managerId
    // Two managers who each manage a group inside the other's would loop: stop at the first repeat.
    while (next !== undefined && !seen.has(next)) {
      line.push(next)
      seen.add(next)
      next = reportsTo.get(next)?.[0]?.managerId
    }
    return line
  }

  function managersAbove(groupId: string): string[] {
    const parents = groupById.get(groupId)?.parents.map((parent) => parent.id) ?? []
    return nearestManagers(parents, '')
  }

  return { reportsTo, reportsFrom, lineUp, managersAbove }
}
