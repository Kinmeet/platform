import { describe, expect, it } from 'vitest'
import { safeguardingContent } from '../../../../app/utils/safeguarding-content'

// How the lead's view lays out a handed-over item (#93). Made-up content only.
describe('safeguardingContent', () => {
  it('reads an item handed over from a form', () => {
    const content = JSON.stringify({
      form: 'sample-form',
      version: 3,
      address: 'test.fox@example.org',
      answers: [
        { question: 'Anything else?', answer: 'A made-up disclosure.' },
        { question: 'Which days?', answer: ['Saturday', 'Sunday'] },
        { question: 'Over 18?', answer: true },
      ],
    })
    expect(safeguardingContent(content)).toEqual({
      form: 'sample-form',
      version: 3,
      address: 'test.fox@example.org',
      rows: [
        { label: 'Anything else?', text: 'A made-up disclosure.' },
        { label: 'Which days?', text: 'Saturday, Sunday' },
        { label: 'Over 18?', text: 'true' },
      ],
      comments: [],
      mail: [],
      raw: null,
    })
  })

  it('shows the say hello emails that came with a response, oldest first (#411)', () => {
    const content = JSON.stringify({
      form: 'hello',
      version: 1,
      address: 'test.fox@example.org',
      answers: [{ question: 'Your message', answer: 'A made-up message.' }],
      mail: [
        { direction: 'out', at: 1_800_000_000, text: 'A made-up reply.' },
        { direction: 'in', at: 1_800_000_100, text: 'A made-up answer back.' },
        { direction: 'sideways', text: 'Made-up mail with no date.' },
      ],
    })
    expect(safeguardingContent(content).mail).toEqual([
      { direction: 'out', at: 1_800_000_000, text: 'A made-up reply.' },
      { direction: 'in', at: 1_800_000_100, text: 'A made-up answer back.' },
      { direction: 'out', at: null, text: 'Made-up mail with no date.' },
    ])
  })

  it("shows reviewers' comments that came with a response (#196)", () => {
    const content = JSON.stringify({
      form: 'sample-form',
      version: 1,
      address: 'test.fox@example.org',
      answers: [{ question: 'Anything else?', answer: 'A made-up answer.' }],
      review_comments: [{ reviewer: 'Test Organiser', stage: 'vote', comment: 'A made-up worry.' }],
    })
    expect(safeguardingContent(content).comments).toEqual([
      { reviewer: 'Test Organiser', stage: 'vote', comment: 'A made-up worry.' },
    ])
  })

  it('reads a reviewer comment passed on by itself (#196)', () => {
    const content = JSON.stringify({
      form: 'sample-form',
      response: '00000000-0000-4000-8000-000000000001',
      review_comment: { reviewer: 'Test Organiser', stage: 'vote', comment: 'A made-up worry.' },
    })
    expect(safeguardingContent(content)).toEqual({
      form: 'sample-form',
      version: null,
      address: null,
      rows: [],
      comments: [{ reviewer: 'Test Organiser', stage: 'vote', comment: 'A made-up worry.' }],
      mail: [],
      raw: null,
    })
  })

  it('shows every field of an item from the old lists', () => {
    const content = JSON.stringify({ callName: 'Test Fox', message: 'A made-up message.' })
    expect(safeguardingContent(content)).toMatchObject({
      form: null,
      rows: [
        { label: 'callName', text: 'Test Fox' },
        { label: 'message', text: 'A made-up message.' },
      ],
      raw: null,
    })
  })

  it('keeps an answer with no question, and odd values, as text', () => {
    const content = JSON.stringify({
      answers: ['Loose text', { question: 'Q', answer: { nested: 1 } }, { answer: null }],
    })
    expect(safeguardingContent(content).rows).toEqual([
      { label: '', text: 'Loose text' },
      { label: 'Q', text: '{"nested":1}' },
      { label: '', text: '' },
    ])
  })

  it('shows anything else as the text it is, so nothing is hidden', () => {
    for (const content of ['not json at all', '"a string"', '[1,2]', 'null'])
      expect(safeguardingContent(content)).toMatchObject({ rows: [], raw: content })
  })
})
