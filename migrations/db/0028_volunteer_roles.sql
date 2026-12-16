-- Migration number: 0028
-- Volunteer roles move from code into D1, so admins add, word, order, list and open them in the
-- admin without a release (ADR-0020). Until now each role was a file in shared/forms/roles/ with
-- its words in i18n/locales/en-GB.json under `roles`.
--
-- These are the roles we recruit for, as the public site lists them. They are not the P4 roles
-- that decide what a signed-in person may do, which stay reviewed code (shared/privacy/roles.ts).
--
-- `content` holds the role's words per locale as JSON, checked by `roleContentSchema` in
-- shared/volunteer-roles.ts on every save and read; a row that no longer parses is never shown.
-- `revision` goes up by one on every save, so two people editing at once can't overwrite each
-- other. `position` orders the list (1 first); it isn't unique, so a move can swap two rows in one
-- batch, and ties fall back to the slug.
--
-- No personal data: only the words a visitor reads. Who changed a role is in `audit_log`.
--
-- The six rows are the roles as they were in code, with the founder's copy edits from #363 (the
-- trustee's "What it asks" and the treasurer's time). The trustee stays open with its stored form
-- (migration 0011); the other five stay drafts, as they were. Their ids are fixed so tests can
-- name them.

CREATE TABLE volunteer_roles (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'listed', 'open')),
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT volunteer_roles_slug CHECK (
    length(slug) BETWEEN 2 AND 32 AND slug NOT GLOB '*[^a-z0-9-]*'
    AND slug NOT GLOB '-*' AND slug NOT GLOB '*-'
  ),
  CONSTRAINT volunteer_roles_position CHECK (position >= 1),
  CONSTRAINT volunteer_roles_revision CHECK (revision >= 1),
  CONSTRAINT volunteer_roles_content CHECK (json_valid(content) AND length(content) <= 131072)
) STRICT;

CREATE INDEX volunteer_roles_by_position ON volunteer_roles (position, slug);

INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('create_volunteer_role', 'volunteer_roles', 1),
  ('edit_volunteer_role', 'volunteer_roles', 1),
  ('list_volunteer_role', 'volunteer_roles', 1),
  ('open_volunteer_role', 'volunteer_roles', 1),
  ('unlist_volunteer_role', 'volunteer_roles', 1),
  ('move_volunteer_role', 'volunteer_roles', 1),
  ('delete_volunteer_role', 'volunteer_roles', 1);

INSERT INTO volunteer_roles (id, slug, status, position, revision, content, created_at, updated_at)
VALUES
  ('00000000-0000-4000-8000-0000000a0001', 'trustee', 'open', 1, 1, '{"en-GB":{"title":"Trustee","summary":"Hold the keys with us: co-sign for the bank account, vote on big decisions, and say no when something''s wrong.","tags":[{"text":"Volunteer","paid":false},{"text":"3 to 5 people","paid":false},{"text":"An evening a month","paid":false}],"page":{"apply":"Apply to be a trustee","sections":[{"heading":"What it involves","body":"Trustees hold Kinmeet to account. You''ll co-sign for the bank account with one other trustee, vote on the decisions that go in the decisions log, and read the minutes and the accounts with a critical eye. If something''s wrong, you''re one of the people who can say so and make it stop."},{"heading":"What it asks","body":"An evening a month for a video meeting, replying to messages within a week, and reading the minutes and the accounts when they''re published."},{"heading":"What you get","body":"A say in how Kinmeet works from the very beginning, a written role description and a handover note, and a first meeting with the agenda already written."},{"heading":"Good to know","body":"We''re registering Kinmeet as a charity (a CIO) straight away. We''ll ask the Charity Commission to keep trustees'' names off its public register, but it only agrees where there''s evidence of risk. If it says no, your legal name will be on the register. That''s the one place it would appear, and we''ll talk it through before you commit. If you''d personally be at risk, you can ask for your own name to be withheld too, and we''ll help with that."}],"glance":[{"label":"Paid?","value":"Volunteer"},{"label":"How many","value":"3 to 5 people"},{"label":"Time","value":"An evening a month, plus replies within a week"},{"label":"Checks","value":"A basic DBS (criminal record) check, which we arrange and pay for, or enhanced if our checking body confirms the role is eligible"},{"label":"You need to be","value":"18 or over, and not related to, in a relationship with, or living with anyone already on the founding team"}],"next":[{"title":"We reply within seven days","body":"Even if it''s to say we need a bit longer."},{"title":"A 30-minute chat","body":"On video or in a café, your choice. Bring questions; it''s for you too."},{"title":"References, then we decide","body":"We ask two people who know you for a short reference. If it''s a no, we tell you why."},{"title":"If it''s a yes","body":"A basic DBS check, which we arrange and pay for, a handover pack, and your appointment recorded in the minutes by role title."}]}}}', unixepoch(), unixepoch()),
  ('00000000-0000-4000-8000-0000000a0002', 'artist-mark', 'draft', 2, 1, '{"en-GB":{"title":"Artist: the mark","summary":"Draw our open-ring logo: leaves, stones and prints in a circle, with a gap for the door.","tags":[{"text":"Paid","paid":true},{"text":"1 person","paid":false},{"text":"One commission","paid":false}],"page":{"apply":"","sections":[],"glance":[],"next":[]}}}', unixepoch(), unixepoch()),
  ('00000000-0000-4000-8000-0000000a0003', 'artist-illustration', 'draft', 3, 1, '{"en-GB":{"title":"Artist: illustration","summary":"The picnic scene on the front page, and a set of small spot drawings to go with it.","tags":[{"text":"Paid","paid":true},{"text":"1 or 2 people","paid":false},{"text":"Paid per piece","paid":false}],"page":{"apply":"","sections":[],"glance":[],"next":[]}}}', unixepoch(), unixepoch()),
  ('00000000-0000-4000-8000-0000000a0004', 'safeguarding-lead', 'draft', 4, 1, '{"en-GB":{"title":"Safeguarding lead","summary":"The person anyone can turn to with a worry about someone''s safety, including young people themselves. Trained before your first case, with a deputy to share the load.","tags":[{"text":"Volunteer","paid":false},{"text":"A trustee role","paid":false},{"text":"1 person","paid":false},{"text":"On call for concerns, with a deputy","paid":false}],"page":{"apply":"","sections":[],"glance":[],"next":[]}}}', unixepoch(), unixepoch()),
  ('00000000-0000-4000-8000-0000000a0005', 'treasurer', 'draft', 5, 1, '{"en-GB":{"title":"Treasurer","summary":"Keep the accounts, and publish a money summary by category every quarter, so anyone can see where it goes.","tags":[{"text":"Volunteer","paid":false},{"text":"A trustee role","paid":false},{"text":"1 person","paid":false},{"text":"A few minutes a week","paid":false}],"page":{"apply":"","sections":[],"glance":[],"next":[]}}}', unixepoch(), unixepoch()),
  ('00000000-0000-4000-8000-0000000a0006', 'pilot-group-lead', 'draft', 6, 1, '{"en-GB":{"title":"Pilot group lead","summary":"Run one of our first meets near you, with friends if you''ve got them. We haven''t picked any places yet: tell us where you are and we''ll choose from who applies.","tags":[{"text":"Volunteer","paid":false},{"text":"A few people, plus friends","paid":false},{"text":"One Saturday a month","paid":false}],"page":{"apply":"","sections":[],"glance":[],"next":[]}}}', unixepoch(), unixepoch());
