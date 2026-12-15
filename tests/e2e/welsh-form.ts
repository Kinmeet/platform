// A made-up form offered in English and Welsh, seeded beside the trustee application so
// stored-form.spec.ts can check that the author's Welsh is marked as Welsh and our own words are
// not (WCAG 3.1.2, Robin, #181). Not a real form: the Welsh is short sample text.
import type { Definition } from '../../shared/forms/engine'
import type { FormSettings } from '../../shared/forms/policy'

export const welshFormPath = '/f/sample-welsh'

const english = {
  title: 'About the meet',
  note: 'This is a short sample form.',
  question: 'Will you come to the next meet?',
}
const welsh = {
  title: 'Am y cyfarfod',
  note: 'Ffurflen sampl fer yw hon.',
  question: 'Fyddwch chi’n dod i’r cyfarfod nesaf?',
}

export const welshForm: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: english.title,
      items: [
        { kind: 'content', id: 'note', text: english.note },
        {
          kind: 'question',
          id: 'coming',
          key: 'coming',
          type: 'yesno',
          label: english.question,
          required: true,
          dataClass: 'internal',
        },
      ],
    },
  ],
  translations: {
    cy: {
      'page:p1.title': { text: welsh.title, source: english.title },
      'item:note.text': { text: welsh.note, source: english.note },
      'item:coming.label': { text: welsh.question, source: english.question },
    },
  },
}

export const welshFormSettings: FormSettings = {
  purpose: 'trustee_application',
  readers: ['secretary'],
  audience: 'anyone',
  locales: ['en-GB', 'cy'],
}

export const welshText = welsh
