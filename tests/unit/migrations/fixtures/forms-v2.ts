// Say hello as migration 0020 stored it, as published version 2, frozen word for word. The seed
// in `shared/forms/seeds/say-hello.ts` has moved on to version 3 (migration 0036, B30), so the
// tests of 0020 compare against this copy. Never edit it: 0020 is merged and doesn't change.
import type { Definition } from '../../../../shared/forms/engine/types'

export const sayHelloV2: Definition = {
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
