import type { Definition } from '../engine/types'
import type { FormSettings } from '../policy'

/**
 * Say hello (#14), as a form in the engine's format (ADR-0011 phase 4). Its wording is the
 * reviewed text of the ADR-0010 `hello` form and the page it was drawn on; only the shape is new.
 * It asks what to call you, an address to reply to and a message, and nothing else. It has no
 * stages: a message is received, and its keeping time counts from the last reply (P3).
 *
 * This is version 2 (migration 0020, #312): the call name asks the browser for a nickname, not a
 * full name, and says in the old words what is missing when it is left empty. Version 1, as 0011
 * stored it, is frozen in `tests/unit/migrations/fixtures/forms-v1.ts`.
 */
export const sayHello: Definition = {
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
          requiredMessage: 'Tell us what to call you. A community name is fine.',
          dataClass: 'personal',
          validation: [{ rule: 'maxLength', value: 60 }],
          autocomplete: 'nickname',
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

export const sayHelloSettings: FormSettings = {
  purpose: 'say_hello',
  readers: ['central_team', 'secretary'],
  audience: 'anyone',
}
