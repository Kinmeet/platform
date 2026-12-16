// A made-up form with a "check and send" step (#310), seeded beside the others so
// check-and-send.spec.ts can go through it in a real browser: a choice with "Something else", a
// consent box with a link and its own required message, and an optional long answer. Not a real
// form; the link goes to example.org.
import type { Definition } from '../../shared/forms/engine'
import type { FormSettings } from '../../shared/forms/policy'

export const reviewFormPath = '/f/sample-check'

export const reviewForm: Definition = {
  format: 1,
  presentation: {
    title: 'Sample check form',
    introduction: 'A made-up form for tests.',
    submitLabel: 'Send my sample',
    confirmation: 'A made-up thank you.',
    review: true,
  },
  pages: [
    {
      id: 'p1',
      title: 'Sample choices',
      items: [
        {
          kind: 'question',
          id: 'colour',
          key: 'colour',
          type: 'choice.single',
          label: 'Which sample colour?',
          required: true,
          allowOther: true,
          dataClass: 'internal',
          options: [
            { id: 'red', label: 'Sample red' },
            { id: 'blue', label: 'Sample blue' },
          ],
        },
        {
          kind: 'question',
          id: 'rules',
          key: 'rules',
          type: 'consent',
          label: 'I have read the sample rules.',
          required: true,
          dataClass: 'internal',
          link: { href: 'https://www.example.org/rules', label: 'Read the sample rules' },
          requiredMessage: 'Tick the box to carry on, or go back if a sample rule applies.',
        },
      ],
    },
    {
      id: 'p2',
      title: 'Sample words',
      items: [
        {
          kind: 'question',
          id: 'more',
          key: 'more',
          type: 'text.long',
          label: 'Anything else? (optional)',
          dataClass: 'free-text',
        },
      ],
    },
  ],
}

export const reviewFormSettings: FormSettings = {
  purpose: 'trustee_application',
  readers: ['secretary'],
  audience: 'anyone',
  locales: ['en-GB'],
}
