/**
 * A handed-over item's content (#93), laid out for the lead to read. Items handed over from a
 * form hold `{ form, version, address, answers: [{ question, answer }] }`
 * (`handoverContent` in server/forms/responses.ts), with any reviewers' comments as
 * `review_comments`; a reviewer comment passed on by itself holds `{ form, response,
 * review_comment }` (`reviewCommentContent`, #196). Items from the ADR-0010 lists hold the
 * submission's own fields. Anything else is shown as the text it is, so nothing in an item is
 * ever hidden from the lead. Every value comes back as plain text, to be shown as text only.
 */
export interface SafeguardingContent {
  /** The slug of the form it came from, when it says. */
  form: string | null
  version: number | null
  address: string | null
  rows: { label: string; text: string }[]
  /** Reviewers' comments about the response, with who wrote them and at which stage. */
  comments: ReviewComment[]
  /** The content as stored, when it couldn't be read as any of the above. */
  raw: string | null
}

export interface ReviewComment {
  reviewer: string
  stage: string
  comment: string
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(asText).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function safeguardingContent(content: string): SafeguardingContent {
  const empty = { form: null, version: null, address: null, rows: [], comments: [], raw: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return { ...empty, raw: content }
  }
  if (!isRecord(parsed)) return { ...empty, raw: content }
  const commentOf = (entry: unknown): ReviewComment =>
    isRecord(entry)
      ? {
          reviewer: asText(entry.reviewer),
          stage: asText(entry.stage),
          comment: asText(entry.comment),
        }
      : { reviewer: '', stage: '', comment: asText(entry) }
  if (isRecord(parsed.review_comment) && !('answers' in parsed)) {
    return {
      ...empty,
      form: typeof parsed.form === 'string' ? parsed.form : null,
      comments: [commentOf(parsed.review_comment)],
    }
  }
  if (Array.isArray(parsed.answers)) {
    return {
      form: typeof parsed.form === 'string' ? parsed.form : null,
      version: typeof parsed.version === 'number' ? parsed.version : null,
      address: typeof parsed.address === 'string' ? parsed.address : null,
      rows: parsed.answers.map((entry: unknown) =>
        isRecord(entry)
          ? { label: asText(entry.question), text: asText(entry.answer) }
          : { label: '', text: asText(entry) },
      ),
      comments: Array.isArray(parsed.review_comments) ? parsed.review_comments.map(commentOf) : [],
      raw: null,
    }
  }
  return {
    ...empty,
    rows: Object.entries(parsed).map(([label, value]) => ({ label, text: asText(value) })),
  }
}
