// The shared case set: a definition with answers and facts and the
// outcome expected. The same cases run in Node, in the Worker runtime and in a browser, and a
// difference between them fails the build. Add a case here whenever the engine learns something.
import type { Answers, Context, Definition, Evaluation } from './types'

export interface Case {
  name: string
  definition: Definition
  answers: Answers
  context?: Partial<Context>
  /** Compared part by part: only the keys given are checked, each exactly. */
  expect: Partial<
    Pick<
      Evaluation,
      'visible' | 'required' | 'issues' | 'calculated' | 'route' | 'answers' | 'valid'
    >
  > & { ending?: string | null }
}

const today = '2026-11-17'

/** An offer to help: a person, a way to help, and a question shown for one of the ways only. */
const volunteering: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Who told you about us?',
      items: [
        {
          kind: 'question',
          id: 'who',
          key: 'told_by',
          type: 'record',
          source: 'people.person',
          label: 'Who told you about us?',
          required: true,
          dataClass: 'personal',
          peopleInvolved: true,
        },
        {
          kind: 'question',
          id: 'offer',
          key: 'offer',
          type: 'choice.single',
          label: 'How would you like to help?',
          required: true,
          dataClass: 'internal',
          options: [
            { id: 'org', label: 'Organising' },
            { id: 'hlp', label: 'Helping on the day' },
          ],
          allowOther: true,
        },
        {
          kind: 'question',
          id: 'task',
          key: 'helps_with',
          type: 'text.short',
          label: 'What would you help with?',
          required: true,
          dataClass: 'internal',
          visibleWhen: { left: { answer: 'offer' }, op: 'is', right: { option: 'hlp' } },
        },
        {
          kind: 'question',
          id: 'meet',
          key: 'meet',
          type: 'record',
          source: 'meets.meet',
          label: 'Which meet?',
          dataClass: 'internal',
          visibleWhen: {
            all: [
              { left: { answer: 'offer' }, op: 'is', right: { option: 'hlp' } },
              { left: { answer: 'task' }, op: 'contains', right: { value: 'games' } },
            ],
          },
        },
      ],
    },
    {
      id: 'p2',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'why',
          key: 'reasons',
          type: 'text.long',
          label: 'Why would you like to help?',
          required: true,
          dataClass: 'free-text',
          validation: [{ rule: 'minLength', value: 20, message: 'Tell us a little more.' }],
        },
        {
          kind: 'question',
          id: 'asked',
          key: 'group_told',
          type: 'yesno',
          label: 'Has your local group been told?',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'promise',
          key: 'all_ages_promise',
          type: 'consent',
          label: 'I have read the all-ages promise',
          required: true,
          dataClass: 'internal',
        },
      ],
    },
  ],
}

/** A meet meetProposal: a repeating list of helpers, a budget worked out from it, and routing by answers and facts. */
const meetProposal: Definition = {
  format: 1,
  pages: [
    {
      id: 'about',
      title: 'The meet',
      items: [
        {
          kind: 'question',
          id: 'title',
          key: 'title',
          type: 'text.short',
          label: 'Name of the meet',
          required: true,
          dataClass: 'internal',
          validation: [{ rule: 'maxLength', value: 60 }],
        },
        {
          kind: 'row',
          id: 'dates',
          items: [
            {
              kind: 'question',
              id: 'starts',
              key: 'starts',
              type: 'date',
              label: 'First day',
              required: true,
              dataClass: 'internal',
              validation: [{ rule: 'minDate', value: { today: 28 } }],
            },
            {
              kind: 'question',
              id: 'days',
              key: 'days',
              type: 'number',
              label: 'Number of days',
              required: true,
              dataClass: 'internal',
              validation: [
                { rule: 'whole' },
                { rule: 'min', value: 1 },
                { rule: 'max', value: 10 },
              ],
            },
          ],
        },
        {
          kind: 'question',
          id: 'kit',
          key: 'equipment',
          type: 'yesno',
          label: 'Does the meet need equipment?',
          required: true,
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'kinds',
          key: 'kinds',
          type: 'choice.multiple',
          label: 'Kinds of meet',
          dataClass: 'internal',
          options: [
            { id: 'wlk', label: 'Walk' },
            { id: 'pic', label: 'Picnic' },
            { id: 'gam', label: 'Games' },
          ],
          validation: [{ rule: 'maxChosen', value: 2 }],
        },
      ],
      routes: [
        {
          when: { left: { fact: 'people.volunteer' }, op: 'is-not', right: { value: true } },
          to: { ending: 'volunteers-only' },
        },
        {
          when: { left: { answer: 'kit' }, op: 'is', right: { value: false } },
          to: { page: 'money' },
        },
      ],
    },
    {
      id: 'tech',
      title: 'Equipment',
      items: [
        {
          kind: 'question',
          id: 'kitlist',
          key: 'kit_list',
          type: 'text.long',
          label: 'List the equipment',
          required: true,
          dataClass: 'internal',
        },
      ],
    },
    {
      id: 'money',
      title: 'Helpers and costs',
      items: [
        {
          kind: 'group',
          id: 'helpers',
          key: 'helpers',
          label: 'Helpers',
          min: 1,
          max: 3,
          items: [
            {
              kind: 'question',
              id: 'role',
              key: 'role',
              type: 'choice.dropdown',
              label: 'Role',
              required: true,
              dataClass: 'internal',
              options: [
                { id: 'org', label: 'Organiser' },
                { id: 'hlp', label: 'Helper' },
              ],
            },
            {
              kind: 'question',
              id: 'cost',
              key: 'cost',
              type: 'money',
              label: 'Expenses',
              dataClass: 'internal',
            },
            {
              kind: 'question',
              id: 'exp',
              key: 'experience',
              type: 'text.long',
              label: 'Organising experience',
              required: { left: { answer: 'cost' }, op: 'more-than', right: { value: 10000 } },
              visibleWhen: { left: { answer: 'role' }, op: 'is', right: { option: 'org' } },
              dataClass: 'free-text',
            },
          ],
        },
        {
          kind: 'question',
          id: 'kitcost',
          key: 'kit_budget',
          type: 'money',
          label: 'Equipment budget',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'big',
          key: 'big_budget_reason',
          type: 'text.long',
          label: 'Why so much?',
          required: true,
          dataClass: 'internal',
          visibleWhen: { left: { calculation: 'total' }, op: 'more-than', right: { value: 50000 } },
        },
        {
          kind: 'content',
          id: 'note',
          text: 'Budgets over £500 go to the treasurer.',
          visibleWhen: { left: { calculation: 'total' }, op: 'more-than', right: { value: 50000 } },
        },
      ],
    },
  ],
  calculations: [
    {
      id: 'costs',
      key: 'costs',
      type: 'money',
      expression: { fn: 'sum', group: 'helpers', of: 'cost' },
    },
    {
      id: 'total',
      key: 'total',
      type: 'money',
      label: 'Total budget',
      page: 'money',
      expression: {
        fn: 'add',
        args: [
          { calculation: 'costs' },
          {
            fn: 'choose',
            when: { left: { answer: 'kitcost' }, op: 'answered' },
            then: { answer: 'kitcost' },
            else: { value: 0 },
          },
        ],
      },
    },
    {
      id: 'each',
      key: 'per_day',
      type: 'money',
      expression: { fn: 'divide', args: [{ calculation: 'total' }, { answer: 'days' }] },
    },
    {
      id: 'closes',
      key: 'closes',
      type: 'date',
      expression: {
        fn: 'add-days',
        args: [{ answer: 'starts' }, { fn: 'subtract', args: [{ answer: 'days' }, { value: 1 }] }],
      },
    },
    { id: 'head', key: 'headcount', type: 'number', expression: { fn: 'count', group: 'helpers' } },
  ],
  endings: [
    {
      id: 'volunteers-only',
      title: 'Volunteers only',
      message: 'Meet proposals are open to current volunteers.',
      submits: false,
    },
  ],
}

/** A share: a percentage is worked out as a fraction of one and only reads as a percentage. */
const shares: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Places',
      items: [
        {
          kind: 'question',
          id: 'taken',
          key: 'taken',
          type: 'number',
          label: 'Places taken',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'places',
          key: 'places',
          type: 'number',
          label: 'Places at the meet',
          dataClass: 'internal',
        },
      ],
    },
  ],
  calculations: [
    {
      id: 'full',
      key: 'full',
      type: 'percent',
      label: 'How full',
      page: 'p1',
      expression: { fn: 'divide', args: [{ answer: 'taken' }, { answer: 'places' }] },
    },
    {
      id: 'left',
      key: 'left',
      type: 'number',
      expression: {
        fn: 'subtract',
        args: [
          { answer: 'places' },
          {
            fn: 'choose',
            when: { left: { answer: 'taken' }, op: 'answered' },
            then: { answer: 'taken' },
            else: { value: 0 },
          },
        ],
      },
    },
  ],
}

const fullMeetProposal: Answers = {
  title: 'Spring walk',
  starts: '2027-02-10',
  days: 3,
  kit: false,
  helpers: [
    { role: 'org', cost: 5000, exp: 'Two picnics' },
    { role: 'hlp', cost: 5000, exp: 'hidden for a helper' },
  ],
  kitcost: 30001,
}

export const CASES: Case[] = [
  {
    name: 'a question shown by an option, and its answer kept',
    definition: volunteering,
    answers: {
      who: 'acc_1',
      offer: 'hlp',
      task: 'Walks',
      why: 'I have run the games at three meets.',
      promise: true,
    },
    expect: {
      visible: {
        p1: true,
        who: true,
        offer: true,
        task: true,
        meet: false,
        p2: true,
        why: true,
        asked: true,
        promise: true,
      },
      valid: true,
      route: ['p1', 'p2'],
      ending: null,
    },
  },
  {
    name: 'the hidden answer: a value sent for a hidden question is dropped, and so is what hung on it',
    definition: volunteering,
    answers: {
      who: 'acc_1',
      offer: 'org',
      task: 'Board games',
      meet: 'meet_1',
      why: 'Two years of helping on walks.',
      promise: true,
      extra: 'not a question',
    },
    expect: {
      visible: {
        p1: true,
        who: true,
        offer: true,
        task: false,
        meet: false,
        p2: true,
        why: true,
        asked: true,
        promise: true,
      },
      answers: { who: 'acc_1', offer: 'org', why: 'Two years of helping on walks.', promise: true },
      valid: true,
    },
  },
  {
    name: 'all of two conditions, and text compared without regard to case',
    definition: volunteering,
    answers: { who: 'acc_1', offer: 'hlp', task: '  BOARD GAMES at the picnic ', meet: 'meet_1' },
    expect: {
      visible: {
        p1: true,
        who: true,
        offer: true,
        task: true,
        meet: true,
        p2: true,
        why: true,
        asked: true,
        promise: true,
      },
    },
  },
  {
    name: "required, the form's own message, and a consent left unticked",
    definition: volunteering,
    answers: { offer: 'hlp', why: 'Too short', promise: false },
    expect: {
      required: { who: true, offer: true, task: true, why: true, asked: false, promise: true },
      issues: {
        who: [{ rule: 'required' }],
        task: [{ rule: 'required' }],
        why: [
          { rule: 'minLength', message: 'Tell us a little more.', params: { min: 20, length: 9 } },
        ],
        promise: [{ rule: 'required' }],
      },
      valid: false,
    },
  },
  {
    name: 'an "Other" answer needs its text, and an unknown option is refused',
    definition: volunteering,
    answers: { who: 'acc_1', offer: 'other', why: 'x'.repeat(20), promise: true },
    expect: { issues: { offer: [{ rule: 'other' }] } },
  },
  {
    name: 'an "Other" answer with its text is kept',
    definition: volunteering,
    answers: {
      who: 'acc_1',
      offer: 'other',
      'offer:other': 'First aid',
      why: 'x'.repeat(20),
      promise: true,
    },
    expect: {
      valid: true,
      answers: {
        who: 'acc_1',
        offer: 'other',
        'offer:other': 'First aid',
        why: 'x'.repeat(20),
        promise: true,
      },
    },
  },
  {
    name: 'an option that does not exist',
    definition: volunteering,
    answers: { who: 'acc_1', offer: 'mascot', why: 'x'.repeat(20), promise: true },
    expect: { issues: { offer: [{ rule: 'option' }] } },
  },
  {
    name: 'a route skips a page, and the skipped page is hidden',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: { ...fullMeetProposal, kitlist: 'sent anyway' },
    expect: {
      route: ['about', 'money'],
      ending: null,
      valid: true,
      visible: {
        about: true,
        title: true,
        dates: true,
        starts: true,
        days: true,
        kit: true,
        kinds: true,
        tech: false,
        kitlist: false,
        money: true,
        helpers: true,
        'helpers.0.role': true,
        'helpers.0.cost': true,
        'helpers.0.exp': true,
        'helpers.1.role': true,
        'helpers.1.cost': true,
        'helpers.1.exp': false,
        kitcost: true,
        big: false,
        note: false,
      },
      answers: {
        title: 'Spring walk',
        starts: '2027-02-10',
        days: 3,
        kit: false,
        helpers: [
          { role: 'org', cost: 5000, exp: 'Two picnics' },
          { role: 'hlp', cost: 5000 },
        ],
        kitcost: 30001,
      },
    },
  },
  {
    name: 'pennies: money stays in whole minor units and a three-way split rounds once',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: fullMeetProposal,
    expect: {
      calculated: { costs: 10000, total: 40001, each: 13334, closes: '2027-02-12', head: 2 },
    },
  },
  {
    name: 'a calculation with an empty input is empty, but a sum counts nothing as nothing',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: { title: 'Spring walk', kit: false, helpers: [{ role: 'hlp' }] },
    expect: { calculated: { costs: 0, total: 0, each: null, closes: null, head: 1 } },
  },
  {
    name: "the forged fact: without the server's fact the form ends early and stores nothing",
    definition: meetProposal,
    context: { facts: {} },
    answers: fullMeetProposal,
    expect: {
      route: ['about'],
      ending: 'volunteers-only',
      visible: {
        about: true,
        title: true,
        dates: true,
        starts: true,
        days: true,
        kit: true,
        kinds: true,
        tech: false,
        kitlist: false,
        money: false,
        helpers: false,
        kitcost: false,
        big: false,
        note: false,
      },
      answers: { title: 'Spring walk', starts: '2027-02-10', days: 3, kit: false },
    },
  },
  {
    name: 'a calculation shows a question, which is then required',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: { ...fullMeetProposal, kit: true, kitlist: 'Two gazebos', kitcost: 45000 },
    expect: {
      route: ['about', 'tech', 'money'],
      calculated: { costs: 10000, total: 55000, each: 18333, closes: '2027-02-12', head: 2 },
      issues: { big: [{ rule: 'required' }] },
      valid: false,
    },
  },
  {
    name: "inside a repeating group: required by a condition on the same entry, and the group's own limits",
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: {
      ...fullMeetProposal,
      helpers: [
        { role: 'org', cost: 20000 },
        { role: 'org', cost: 100 },
        { cost: 1 },
        { role: 'hlp' },
      ],
    },
    expect: {
      required: {
        title: true,
        starts: true,
        days: true,
        kit: true,
        kinds: false,
        kitcost: false,
        big: true,
        'helpers.0.role': true,
        'helpers.0.cost': false,
        'helpers.0.exp': true,
        'helpers.1.role': true,
        'helpers.1.cost': false,
        'helpers.1.exp': false,
        'helpers.2.role': true,
        'helpers.2.cost': false,
        'helpers.3.role': true,
        'helpers.3.cost': false,
      },
      issues: {
        helpers: [{ rule: 'maxEntries', params: { max: 3 } }],
        'helpers.0.exp': [{ rule: 'required' }],
        'helpers.2.role': [{ rule: 'required' }],
        big: [{ rule: 'required' }],
      },
    },
  },
  {
    name: 'rules at their boundaries: a date relative to today, whole numbers, how many chosen',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: {
      title: 'x'.repeat(61),
      starts: '2026-12-14',
      days: 2.5,
      kit: false,
      kinds: ['wlk', 'pic', 'gam'],
      helpers: [{ role: 'hlp' }],
    },
    expect: {
      issues: {
        title: [{ rule: 'maxLength', params: { max: 60, length: 61 } }],
        starts: [{ rule: 'minDate', params: { date: '2026-12-15' } }],
        days: [{ rule: 'whole' }],
        kinds: [{ rule: 'maxChosen', params: { max: 2 } }],
      },
    },
  },
  {
    name: 'the same rules pass exactly on the boundary',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: {
      title: 'x'.repeat(60),
      starts: '2026-12-15',
      days: 10,
      kit: false,
      kinds: ['wlk', 'pic'],
      helpers: [{ role: 'hlp' }],
    },
    expect: { issues: {}, valid: true },
  },
  {
    name: 'a percentage is a share of one, and a blank counted as nothing still adds up',
    definition: shares,
    answers: { taken: 90, places: 120 },
    expect: { calculated: { full: 0.75, left: 30 } },
  },
  {
    name: 'a percentage of an unanswered question is empty',
    definition: shares,
    answers: { places: 120 },
    expect: { calculated: { full: null, left: 120 } },
  },
  {
    name: 'answers of the wrong type are refused, never coerced',
    definition: meetProposal,
    context: { facts: { 'people.volunteer': true } },
    answers: {
      title: 7 as unknown as string,
      starts: '2027-02-30',
      days: '3',
      kit: 'no',
      kitlist: 'A wrong answer to kit takes no route',
      kinds: ['wlk', 'wlk'],
      helpers: [{ role: 'hlp', cost: 12.5 }],
    },
    expect: {
      issues: {
        title: [{ rule: 'type' }],
        starts: [{ rule: 'type' }],
        days: [{ rule: 'type' }],
        kit: [{ rule: 'type' }],
        kinds: [{ rule: 'option' }],
        'helpers.0.cost': [{ rule: 'type' }],
      },
    },
  },
]

/** Runs one case and says what differs, as a list of readable lines. Empty means it passed. */
export function differences(c: Case, result: Evaluation): string[] {
  const out: string[] = []
  const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
  for (const key of [
    'visible',
    'required',
    'issues',
    'calculated',
    'route',
    'answers',
    'valid',
  ] as const) {
    if (c.expect[key] !== undefined && !same(c.expect[key], result[key]))
      out.push(
        `${key}: expected ${JSON.stringify(sorted(c.expect[key]))}, got ${JSON.stringify(sorted(result[key]))}`,
      )
  }
  if (c.expect.ending !== undefined && (result.ending?.id ?? null) !== c.expect.ending)
    out.push(`ending: expected ${c.expect.ending}, got ${result.ending?.id ?? null}`)
  return out
}
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted)
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
    )
  return v
}
export const CASE_TODAY = today
