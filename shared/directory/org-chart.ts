/**
 * The org chart's shape, built from the reporting lines (./reporting.ts). Each person appears
 * once, under the first person they report to, so the chart is a tree even when a group has
 * several managers. People with nobody reporting to them are stacked in one list under their
 * manager rather than spread sideways, and the people who reach a manager through a group nobody
 * manages sit under a "vacancy" for that group, so the gap is visible.
 *
 * Pure and by id only, so it can be tested on its own; the page adds the names.
 */
import type { ReportingLines } from './reporting'

export type ChartItem =
  | { kind: 'person'; id: string; children: ChartItem[] }
  | { kind: 'vacancy'; groupId: string; managerId: string; children: ChartItem[] }
  | { kind: 'stack'; ids: string[] }

/** A stable key for a chart item among its siblings. */
export function chartKey(item: ChartItem): string {
  if (item.kind === 'person') return item.id
  if (item.kind === 'vacancy') return `vacancy:${item.groupId}`
  return `stack:${item.ids[0] ?? ''}`
}

/**
 * @param peopleIds everyone, in the order to show them
 * @param hidden people shown elsewhere (the board) and left out of the tree unless someone
 *   reports to them
 */
export function orgChart(
  peopleIds: readonly string[],
  lines: Pick<ReportingLines, 'reportsTo' | 'reportsFrom'>,
  hidden: ReadonlySet<string> = new Set(),
): ChartItem[] {
  const primary = (id: string) => lines.reportsTo.get(id)?.[0]
  const kidsOf = (id: string) =>
    (lines.reportsFrom.get(id) ?? []).filter((kid) => primary(kid)?.managerId === id)
  /**
   * Whether someone belongs in the tree: anyone not shown elsewhere, and a board member only when
   * someone who is in the tree reports to them (not when their only reports are on the board too).
   */
  const shownMemo = new Map<string, boolean>()
  function shown(id: string, visiting: ReadonlySet<string> = new Set()): boolean {
    if (!hidden.has(id)) return true
    const known = shownMemo.get(id)
    if (known !== undefined) return known
    if (visiting.has(id)) return false
    const inner = new Set(visiting).add(id)
    const result = kidsOf(id).some((kid) => shown(kid, inner))
    if (visiting.size === 0) shownMemo.set(id, result)
    return result
  }
  /** Everyone already drawn, so nobody is drawn twice. */
  const placed = new Set<string>()

  /** The people under one manager, or under one of their vacancies, as chart items. */
  function branch(ids: string[], path: ReadonlySet<string>): ChartItem[] {
    const items: ChartItem[] = []
    const stack: string[] = []
    for (const id of ids) {
      if (path.has(id) || placed.has(id) || !shown(id)) continue
      placed.add(id)
      const below = kidsOf(id).filter((kid) => !path.has(kid) && !placed.has(kid) && shown(kid))
      if (below.length === 0) stack.push(id)
      else items.push(node(id, path))
    }
    if (stack.length > 0) items.push({ kind: 'stack', ids: stack })
    return items
  }

  function node(id: string, path: ReadonlySet<string>): ChartItem {
    const inner = new Set(path).add(id)
    const kids = kidsOf(id)
    const direct = kids.filter((kid) => primary(kid)?.viaGroupId == null)
    const children = branch(direct, inner)
    const vacancies = new Map<string, string[]>()
    for (const kid of kids) {
      const via = primary(kid)?.viaGroupId
      if (via) vacancies.set(via, [...(vacancies.get(via) ?? []), kid])
    }
    for (const [groupId, ids] of vacancies) {
      const under = branch(ids, inner)
      if (under.length > 0)
        children.push({ kind: 'vacancy', groupId, managerId: id, children: under })
    }
    return { kind: 'person', id, children }
  }

  const roots = peopleIds.filter((id) => (lines.reportsTo.get(id) ?? []).length === 0)
  const chart = branch(roots, new Set())
  // People whose reporting lines loop (two managers who each manage a group inside the other's)
  // have no way up to the top, so walking down from it never reaches them. Start a new tree at
  // the first of them, in the order given, until everyone is drawn.
  for (const id of peopleIds) {
    if (placed.has(id) || !shown(id)) continue
    chart.push(...branch([id], new Set()))
  }
  return chart
}
