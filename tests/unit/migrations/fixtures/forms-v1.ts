// The two seeded forms as migration 0011 stored them, as published version 1, frozen word for
// word. The seeds in `shared/forms/seeds/` have moved on to version 2 (migration 0020, #312), so
// the tests of 0011 compare against this copy. Never edit it: 0011 is merged and doesn't change.
import type { Definition } from '../../../../shared/forms/engine/types'
import type { FormSettings } from '../../../../shared/forms/policy'

export const sayHelloV1: Definition = {
  format: 1,
  presentation: {
    title: 'Say hello',
    introduction:
      'Questions, ideas, or just curious? A real person reads every message and replies within a week.',
    submitLabel: 'Send message',
    confirmation:
      'Thanks. Your message is with us. We reply within a week, to the email address you gave.',
  },
  pages: [
    {
      id: 'write',
      title: 'Write to us',
      items: [
        {
          kind: 'question',
          id: 'call_name',
          key: 'call_name',
          type: 'text.short',
          label: 'What should we call you?',
          help: 'Your name or your community name.',
          required: true,
          dataClass: 'personal',
          validation: [{ rule: 'maxLength', value: 60 }],
        },
        {
          kind: 'respondent',
          id: 'respondent',
          label: 'Email address',
          help: "So we can reply. We won't use it for anything else.",
        },
        {
          kind: 'question',
          id: 'message',
          key: 'message',
          type: 'text.long',
          label: 'Your message',
          required: true,
          dataClass: 'free-text',
          validation: [{ rule: 'maxLength', value: 2000 }],
        },
      ],
    },
  ],
}

export const sayHelloSettingsV1: FormSettings = {
  purpose: 'say_hello',
  readers: ['central_team', 'secretary'],
  audience: 'anyone',
}

export const trusteeApplicationV1: Definition = {
  format: 1,
  presentation: {
    title: 'Apply to be a founding trustee',
    introduction:
      'This takes about five minutes. We only ask what we need to get in touch and have a first chat.',
    submitLabel: 'Send my application',
    confirmation:
      'Thanks for applying. We will reply by email to arrange a chat. Nothing is decided yet.',
    progress: true,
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
          label:
            "I've read the Charity Commission's rules on who can't be a trustee, and as far as I know none apply to me.",
          help: 'Read the rules on GOV.UK: https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions',
          required: true,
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
          dataClass: 'personal',
          validation: [{ rule: 'maxLength', value: 60 }],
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

export const trusteeApplicationSettingsV1: FormSettings = {
  purpose: 'trustee_application',
  readers: ['secretary', 'safeguarding_lead', 'chair'],
  audience: 'anyone',
}
