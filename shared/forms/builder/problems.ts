// What the builder shows for each problem the engine checks and the purpose rules find (ADR-0011):
// where it sits, so the outline can mark the page or question, and its message key and values.
import type { Problem } from '../engine/checks'
import type { PolicyProblem } from '../policy'

export type AnyProblem = Problem | PolicyProblem

/** What a problem is about: an item or page id, `form` for the form's own words, or `settings`. */
export function problemTarget(at: string): string {
  if (at.startsWith('settings.')) return 'settings'
  if (at.startsWith('form.') || at === 'form') return 'form'
  const slot = /^(?:item|page|calculation|ending|stage|move):([^.]+)/.exec(at)
  return slot ? slot[1]! : at
}

/** Problems by what they are about, so each place shows its own. */
export function problemsByTarget(problems: readonly AnyProblem[]): Map<string, AnyProblem[]> {
  const out = new Map<string, AnyProblem[]>()
  for (const problem of problems) {
    const target = problemTarget(problem.at)
    out.set(target, [...(out.get(target) ?? []), problem])
  }
  return out
}

/** The translation key of a problem's message. Policy and engine codes never share a name. */
export const problemKey = (problem: AnyProblem): string => `forms.builder.problems.${problem.code}`
