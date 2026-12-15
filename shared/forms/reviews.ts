import type { Review, ScoreSummary, Tally, Vote } from './engine'

/**
 * What a person may see of a response's review, as `/api/admin/f/<id>/responses/<rid>` sends it
 * (server/forms/reviews.ts works it out; the responses screen shows it).
 */

export interface OwnReview {
  id: string
  status: 'submitted' | 'conflicted'
  vote: Vote | null
  scores: Record<string, number>
  comment: string
  at: number
}

export interface RoundView {
  /** The stage's key, and its name. */
  stageKey: string
  stage: string
  mode: Review['mode']
  /** The response is still in the stage, so reviews can be handed in. */
  open: boolean
  released: boolean
  /** Reviewers see each other's reviews before release. */
  inTheOpen: boolean
  secret: boolean
  submitted: number
  conflicted: number
  /** A vote: the least number who must vote. */
  quorum: number | null
  quorate: boolean
  /** Whether this person reviews at this stage, and may release the round. */
  reviewer: boolean
  decider: boolean
  /** Whether this person may pass a comment to the safeguarding lead. */
  handOver: boolean
  /** This person's own review, if they have handed one in. */
  mine: OwnReview | null
  /** A vote's count, once this person may see it. */
  tally: Tally | null
  /** A scored round's summary, once this person may see it. */
  summary: ScoreSummary | null
  /** Each review with its reviewer's name, where this person may see who said what. */
  reviews:
    | {
        id: string
        name: string
        vote: Vote | null
        scores: Record<string, number>
        comment: string
      }[]
    | null
}
