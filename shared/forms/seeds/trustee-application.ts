import type { Definition } from '../engine/types'
import type { FormSettings } from '../policy'

/**
 * The founding-trustee application (F8), as the first form in the engine's format. Its wording is
 * the reviewed version 1 text of the ADR-0010 `trustee` form; only the shape is new. The first
 * stage asks for a community name and an address to reply to, and nothing else about the person.
 *
 * The two answers that stop an application (under 18, or not independent of the founding team) now
 * route to endings that do not submit, so nothing is stored, as the old stop reasons did.
 *
 * This is version 2 (migration 0020, #312), which brings back what the form did before the engine:
 * a "check and send" step, the GOV.UK rules as a link under a "Trustee rules" heading, a nickname
 * for the browser to suggest, and the old words for each answer left out. Version 1, as 0011
 * stored it, is frozen in `tests/unit/migrations/fixtures/forms-v1.ts`.
 */
export const trusteeApplication: Definition = {
  format: 1,
  presentation: {
    title: 'Apply to be a founding trustee',
    introduction:
      'This takes about five minutes. We only ask what we need to get in touch and have a first chat.',
    submitLabel: 'Send my application',
    confirmation:
      'Thanks for applying. We will reply by email to arrange a chat. Nothing is decided yet.',
    progress: true,
    review: true,
  },
  pages: [
    {
      id: 'checks',
      title: 'A few checks first',
      items: [
        {
          kind: 'question',
          id: 'over_18',
          key: 'over_18',
          type: 'yesno',
          label: 'Are you 18 or over?',
          required: true,
          requiredMessage: 'Choose an answer to carry on.',
          dataClass: 'internal',
        },
        {
          kind: 'question',
          id: 'connection',
          key: 'connection_to_founders',
          type: 'choice.single',
          label: 'Are you connected to anyone already on the founding team?',
          help: "Trustees, including the treasurer and safeguarding lead, need to be independent of each other. Roles that aren't trustee roles, like the artists and pilot group leads, don't have this rule.",
          required: true,
          dataClass: 'internal',
          options: [
            { id: 'no', label: 'No' },
            {
              id: 'related',
              label: "Yes: we're related, in a relationship, or live together",
            },
            { id: 'friend', label: "Yes: we're friends, or know each other" },
            { id: 'not_sure', label: 'Not sure' },
          ],
          requiredMessage: 'Choose an answer to carry on.',
        },
        {
          kind: 'content',
          id: 'friend_note',
          text: "That's fine. Trustees who know each other say so to the rest of the board, and step out of any decision where it could matter.",
          visibleWhen: { left: { answer: 'connection' }, op: 'is', right: { option: 'friend' } },
        },
        {
          kind: 'content',
          id: 'not_sure_note',
          text: "That's fine. Carry on, and we'll talk it through when we chat.",
          visibleWhen: { left: { answer: 'connection' }, op: 'is', right: { option: 'not_sure' } },
        },
        {
          kind: 'question',
          id: 'rules',
          key: 'trustee_rules_confirmed',
          type: 'consent',
          heading: 'Trustee rules',
          label:
            "I've read the Charity Commission's rules on who can't be a trustee, and as far as I know none apply to me.",
          link: {
            href: 'https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions',
            label: 'Read the rules on GOV.UK',
          },
          required: true,
          requiredMessage:
            'Tick the box to confirm, or go back if one of the rules applies to you.',
          dataClass: 'internal',
        },
      ],
      routes: [
        {
          when: { left: { answer: 'over_18' }, op: 'is', right: { value: false } },
          to: { ending: 'under_18' },
        },
        {
          when: { left: { answer: 'connection' }, op: 'is', right: { option: 'related' } },
          to: { ending: 'not_independent' },
        },
      ],
    },
    {
      id: 'about_you',
      title: 'About you',
      items: [
        {
          kind: 'question',
          id: 'call_name',
          key: 'call_name',
          type: 'text.short',
          label: 'What should we call you?',
          help: "Your community name is fine. We don't need your legal name at this stage.",
          required: true,
          requiredMessage: 'Tell us what to call you. A community name is fine.',
          dataClass: 'personal',
          validation: [{ rule: 'maxLength', value: 60 }],
          autocomplete: 'nickname',
        },
        {
          kind: 'respondent',
          id: 'respondent',
          label: 'Your email address',
          help: "We'll only use it to reply about your application.",
        },
      ],
    },
    {
      id: 'answers',
      title: 'Your answers',
      items: [
        {
          kind: 'question',
          id: 'why',
          key: 'why_trustee',
          type: 'text.long',
          label: 'Why would you like to be a trustee?',
          help: "A few sentences is plenty. There's no right answer.",
          required: true,
          requiredMessage: 'Answer this question to carry on. A few sentences is plenty.',
          dataClass: 'free-text',
          validation: [{ rule: 'maxLength', value: 2000 }],
        },
        {
          kind: 'question',
          id: 'experience',
          key: 'experience',
          type: 'text.long',
          label: "Anything you've done that feels relevant? (optional)",
          help: 'Committees, clubs, looking after money, moderating a server. Nothing is fine too.',
          dataClass: 'free-text',
          validation: [{ rule: 'maxLength', value: 2000 }],
        },
        {
          kind: 'content',
          id: 'dbs_note',
          text: "This role needs a basic DBS check, which we arrange and pay for. If our checking body confirms the role is eligible for an enhanced check, we'll arrange that instead. Something on your record doesn't automatically rule you out; we'd talk it through in confidence. We never keep a copy of the certificate, only that we saw it, the date and the outcome.",
        },
      ],
    },
  ],
  endings: [
    {
      id: 'under_18',
      title: 'Trustees need to be 18 or over',
      message:
        "Thanks for wanting to help. Trustees need to be 18 or over, so we can't take an application. We haven't kept anything you told us.",
      submits: false,
    },
    {
      id: 'not_independent',
      title: 'Trustees need to be independent of each other',
      message:
        "Thanks for wanting to help. Trustees need to be independent of each other, so we can't take this application. We haven't kept anything you told us. Other volunteer roles don't have this rule.",
      submits: false,
    },
  ],
  workflow: {
    stages: [
      { key: 'received', name: 'Received', kind: 'pending' },
      { key: 'chatting', name: 'Having a chat', kind: 'in_review' },
      { key: 'appointed', name: 'Appointed', kind: 'approved' },
      { key: 'not_taken', name: 'Not taken forward', kind: 'declined' },
    ],
    transitions: [
      { key: 'chat', from: 'received', to: 'chatting', label: 'Arrange a chat', who: 'staff' },
      {
        key: 'appoint',
        from: 'chatting',
        to: 'appointed',
        label: 'Appoint',
        who: 'staff',
        needsReason: true,
      },
      {
        key: 'decline',
        from: 'chatting',
        to: 'not_taken',
        label: 'Do not take forward',
        who: 'staff',
        needsReason: true,
      },
      {
        key: 'decline_early',
        from: 'received',
        to: 'not_taken',
        label: 'Do not take forward',
        who: 'staff',
        needsReason: true,
      },
    ],
  },
}

export const trusteeApplicationSettings: FormSettings = {
  purpose: 'trustee_application',
  readers: ['secretary', 'safeguarding_lead', 'chair'],
  audience: 'anyone',
}
