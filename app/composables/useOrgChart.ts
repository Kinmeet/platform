import type { InjectionKey, Ref } from 'vue'

/** What every box of the org chart needs from the page, handed down once instead of as props. */
export interface OrgChartContext {
  name: (id: string) => string
  /** A person's first role, as a title, or '' when they have none. */
  role: (id: string) => string
  groupName: (id: string) => string
  /** Everyone who matches the search. */
  matched: Ref<ReadonlySet<string>>
  /** Everyone on a matching person's line up to the top. */
  onLine: Ref<ReadonlySet<string>>
  searching: Ref<boolean>
  /** People who take safeguarding concerns, when the page is asked to show them. */
  safeguarding: Ref<ReadonlySet<string>>
  open: (id: string) => void
}

export const ORG_CHART: InjectionKey<OrgChartContext> = Symbol('org-chart')

/** The org chart's context, from inside one of its boxes. */
export function useOrgChart(): OrgChartContext {
  const context = inject(ORG_CHART)
  if (!context) throw new Error('an org chart box must sit inside the org chart page')
  return context
}
