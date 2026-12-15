// A made-up form with a repeating group, seeded beside the others so css-cascade.spec.ts can
// check that an entry keeps its Tailwind border and padding (#209). Not a real form.
import type { Definition } from '../../shared/forms/engine'
import type { FormSettings } from '../../shared/forms/policy'

export const groupFormPath = '/f/sample-group'

export const groupForm: Definition = {
  format: 1,
  pages: [
    {
      id: 'p1',
      title: 'Who is coming',
      items: [
        {
          kind: 'group',
          id: 'guests',
          key: 'guests',
          label: 'Guests',
          min: 1,
          max: 3,
          items: [
            {
              kind: 'question',
              id: 'first',
              key: 'first',
              type: 'yesno',
              label: 'Is this their first meet?',
              required: true,
              dataClass: 'internal',
            },
          ],
        },
      ],
    },
  ],
}

export const groupFormSettings: FormSettings = {
  purpose: 'trustee_application',
  readers: ['secretary'],
  audience: 'anyone',
  locales: ['en-GB'],
}
