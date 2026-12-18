import type { Definition } from '../engine/types'
import type { FormSettings } from '../policy'

/**
 * Say hello (#14), as a form in the engine's format (ADR-0011 phase 4). Its wording is the
 * reviewed text of the ADR-0010 `hello` form and the page it was drawn on; only the shape is new.
 * It asks what to call you, an address to reply to and a message, and nothing else. It has no
 * stages: a message is received, and its keeping time counts from the last reply (P3).
 *
 * This is version 3 (migration 0036, B30): it promises no timescale for a reply. Version 2
 * (migration 0020, #312) gave the call name a nickname hint and the old words for an empty answer.
 * Versions 1 and 2, as 0011 and 0020 stored them, are frozen in `tests/unit/migrations/fixtures/`.
 */
export const sayHello: Definition = {
  format: 1,
  presentation: {
    title: 'Say hello',
    introduction: 'Questions, ideas, or just curious? A real person reads every message.',
    submitLabel: 'Send message',
    // How a reply comes is said by the page itself, after this, only where an address was given.
    confirmation: 'Thanks. Your message is with us.',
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
