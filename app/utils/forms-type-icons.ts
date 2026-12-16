// An icon for each kind of thing in the form builder's outline, so a row is recognised at a glance
// before its words are read. The names are written out in full, because only icons named in the
// source are bundled (nuxt.config.ts, ADR-0013).
import type { Item, QuestionType } from '#shared/forms/engine'

const QUESTION_ICONS: Record<QuestionType, string> = {
  'text.short': 'i-lucide-type',
  'text.long': 'i-lucide-align-left',
  email: 'i-lucide-mail',
  phone: 'i-lucide-phone',
  url: 'i-lucide-link',
  number: 'i-lucide-hash',
  money: 'i-lucide-pound-sterling',
  date: 'i-lucide-calendar',
  time: 'i-lucide-clock',
  datetime: 'i-lucide-calendar-clock',
  'choice.single': 'i-lucide-circle-dot',
  'choice.multiple': 'i-lucide-square-check',
  'choice.dropdown': 'i-lucide-chevron-down',
  'choice.ranking': 'i-lucide-list-ordered',
  yesno: 'i-lucide-toggle-left',
  rating: 'i-lucide-star',
  scale: 'i-lucide-gauge',
  address: 'i-lucide-map-pin',
  file: 'i-lucide-paperclip',
  consent: 'i-lucide-circle-check',
}

const KIND_ICONS = {
  content: 'i-lucide-pilcrow',
  group: 'i-lucide-repeat',
  row: 'i-lucide-columns-2',
  respondent: 'i-lucide-at-sign',
} as const

/** The icon for a question type, or for a text block, group, pair or respondent's address. */
export function formsTypeIcon(type: QuestionType | keyof typeof KIND_ICONS): string {
  return type in QUESTION_ICONS
    ? QUESTION_ICONS[type as QuestionType]
    : KIND_ICONS[type as keyof typeof KIND_ICONS]
}

/** The icon for an item of the outline. */
export const formsItemIcon = (item: Item): string =>
  formsTypeIcon(item.kind === 'question' ? item.type : item.kind)
