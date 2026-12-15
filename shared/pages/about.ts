/**
 * The About page (plan 6.3, #304): what Kinmeet is and how it is run, from
 * the founding decisions F1 to F7, with no names. Its copy lives under
 * `about` in `i18n/locales/`, one whole sentence per paragraph key.
 *
 * The words are proposed, not agreed, so the page waits for the founder's M1
 * review: its route answers 404 and isn't in `publicRoutes`, so the footer
 * link stays hidden. Publishing is one flag.
 */
export const aboutPage = {
  path: '/about',
  published: false,
  /**
   * Sections in page order, each with its paragraph keys in order, under
   * `about.sections.<id>`. The decision each one restates is in brackets.
   */
  sections: [
    // F1: what meets are, and what Kinmeet doesn't do.
    { id: 'what', paragraphs: ['network', 'meets', 'never', 'where'] },
    // F2 and F7: becoming a charity, and no public meets before then.
    { id: 'when', paragraphs: ['charity', 'no_meets'] },
    // F3 and F4: the board, its roles, how it decides, and the safeguarding lead.
    { id: 'run', paragraphs: ['board', 'roles', 'decisions', 'reserved', 'safeguarding'] },
    // F5 and F6: open by default, what is never published, and no names.
    { id: 'open', paragraphs: ['publish', 'never', 'names'] },
  ],
} as const

export type AboutSection = (typeof aboutPage.sections)[number]
