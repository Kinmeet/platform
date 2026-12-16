// What migration 0029 seeds (ADR-0020): the volunteer roles as they were in code, so the end-to-end
// tests can check the pages draw them. The trustee is open; the rest are drafts. If an admin changes
// a role on a test database, these stop matching it, which is what the tests should catch.
import type { RoleStatus, RoleText } from '../../shared/volunteer-roles'

export interface SeededRole {
  id: string
  slug: string
  status: RoleStatus
  text: RoleText
}

export const seededRoles: readonly SeededRole[] = [
  {
    id: '00000000-0000-4000-8000-0000000a0001',
    slug: 'trustee',
    status: 'open',
    text: {
      title: 'Trustee',
      summary:
        "Hold the keys with us: co-sign for the bank account, vote on big decisions, and say no when something's wrong.",
      tags: [
        {
          text: 'Volunteer',
          paid: false,
        },
        {
          text: '3 to 5 people',
          paid: false,
        },
        {
          text: 'An evening a month',
          paid: false,
        },
      ],
      page: {
        apply: 'Apply to be a trustee',
        sections: [
          {
            heading: 'What it involves',
            body: "Trustees hold Kinmeet to account. You'll co-sign for the bank account with one other trustee, vote on the decisions that go in the decisions log, and read the minutes and the accounts with a critical eye. If something's wrong, you're one of the people who can say so and make it stop.",
          },
          {
            heading: 'What it asks',
            body: "An evening a month for a video meeting, replying to messages within a week, and reading the minutes and the accounts when they're published.",
          },
          {
            heading: 'What you get',
            body: 'A say in how Kinmeet works from the very beginning, a written role description and a handover note, and a first meeting with the agenda already written.',
          },
          {
            heading: 'Good to know',
            body: "We're registering Kinmeet as a charity (a CIO) straight away. We'll ask the Charity Commission to keep trustees' names off its public register, but it only agrees where there's evidence of risk. If it says no, your legal name will be on the register. That's the one place it would appear, and we'll talk it through before you commit. If you'd personally be at risk, you can ask for your own name to be withheld too, and we'll help with that.",
          },
        ],
        glance: [
          {
            label: 'Paid?',
            value: 'Volunteer',
          },
          {
            label: 'How many',
            value: '3 to 5 people',
          },
          {
            label: 'Time',
            value: 'An evening a month, plus replies within a week',
          },
          {
            label: 'Checks',
            value:
              'A basic DBS (criminal record) check, which we arrange and pay for, or enhanced if our checking body confirms the role is eligible',
          },
          {
            label: 'You need to be',
            value:
              '18 or over, and not related to, in a relationship with, or living with anyone already on the founding team',
          },
        ],
        next: [
          {
            title: 'We reply within seven days',
            body: "Even if it's to say we need a bit longer.",
          },
          {
            title: 'A 30-minute chat',
            body: "On video or in a café, your choice. Bring questions; it's for you too.",
          },
          {
            title: 'References, then we decide',
            body: "We ask two people who know you for a short reference. If it's a no, we tell you why.",
          },
          {
            title: "If it's a yes",
            body: 'A basic DBS check, which we arrange and pay for, a handover pack, and your appointment recorded in the minutes by role title.',
          },
        ],
      },
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000a0002',
    slug: 'artist-mark',
    status: 'draft',
    text: {
      title: 'Artist: the mark',
      summary:
        'Draw our open-ring logo: leaves, stones and prints in a circle, with a gap for the door.',
      tags: [
        {
          text: 'Paid',
          paid: true,
        },
        {
          text: '1 person',
          paid: false,
        },
        {
          text: 'One commission',
          paid: false,
        },
      ],
      page: {
        apply: '',
        sections: [],
        glance: [],
        next: [],
      },
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000a0003',
    slug: 'artist-illustration',
    status: 'draft',
    text: {
      title: 'Artist: illustration',
      summary:
        'The picnic scene on the front page, and a set of small spot drawings to go with it.',
      tags: [
        {
          text: 'Paid',
          paid: true,
        },
        {
          text: '1 or 2 people',
          paid: false,
        },
        {
          text: 'Paid per piece',
          paid: false,
        },
      ],
      page: {
        apply: '',
        sections: [],
        glance: [],
        next: [],
      },
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000a0004',
    slug: 'safeguarding-lead',
    status: 'draft',
    text: {
      title: 'Safeguarding lead',
      summary:
        "The person anyone can turn to with a worry about someone's safety, including young people themselves. Trained before your first case, with a deputy to share the load.",
      tags: [
        {
          text: 'Volunteer',
          paid: false,
        },
        {
          text: 'A trustee role',
          paid: false,
        },
        {
          text: '1 person',
          paid: false,
        },
        {
          text: 'On call for concerns, with a deputy',
          paid: false,
        },
      ],
      page: {
        apply: '',
        sections: [],
        glance: [],
        next: [],
      },
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000a0005',
    slug: 'treasurer',
    status: 'draft',
    text: {
      title: 'Treasurer',
      summary:
        'Keep the accounts, and publish a money summary by category every quarter, so anyone can see where it goes.',
      tags: [
        {
          text: 'Volunteer',
          paid: false,
        },
        {
          text: 'A trustee role',
          paid: false,
        },
        {
          text: '1 person',
          paid: false,
        },
        {
          text: 'A few minutes a week',
          paid: false,
        },
      ],
      page: {
        apply: '',
        sections: [],
        glance: [],
        next: [],
      },
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000a0006',
    slug: 'pilot-group-lead',
    status: 'draft',
    text: {
      title: 'Pilot group lead',
      summary:
        "Run one of our first meets near you, with friends if you've got them. We haven't picked any places yet: tell us where you are and we'll choose from who applies.",
      tags: [
        {
          text: 'Volunteer',
          paid: false,
        },
        {
          text: 'A few people, plus friends',
          paid: false,
        },
        {
          text: 'One Saturday a month',
          paid: false,
        },
      ],
      page: {
        apply: '',
        sections: [],
        glance: [],
        next: [],
      },
    },
  },
]

export const seededTrustee = seededRoles.find((role) => role.slug === 'trustee')!
export const seededDrafts = seededRoles.filter((role) => role.status === 'draft')
