-- Say hello and the founding-trustee application move onto the fuller forms
-- engine (ADR-0011 phase 4, #173), at the same addresses: /say-hello and
-- /roles/trustee/apply. Every stored answer moves with them, and the ADR-0010
-- engine's tables go, in this one migration, so no copy is ever left behind
-- in the old tables (Ezra, #194: SG6 and the safeguarding data rule).
--
-- 1. A guard: the migration stops, changing nothing, if any stored answer,
--    choice or form is one this move does not know, rather than lose part of
--    a response.
-- 2. Each form becomes a `forms_forms` form with the same id and status as
--    its ADR-0010 form, so a closed form stays closed, and a published
--    version 1 whose definition and settings are
--    `shared/forms/seeds/say-hello.ts` and `trustee-application.ts`, word for
--    word (a unit test holds them equal). A form the builder already made
--    with the slug `hello` or `trustee` stops the migration (Theo, #194).
-- 3. Every response in `form_submissions` moves, keeping its `id`,
--    `submission_id`, `received_at`, `replied_at`, `outcome_told_at` and
--    `delete_after` exactly as they are, so nobody's data is kept a day
--    longer and the ids in `audit_log` and `safeguarding_items` still match.
--    The call name becomes the `call_name` answer and the email the
--    response's address; `connection_to_founders` becomes `connection`, with
--    its choices renamed; `why_trustee` becomes `why`; empty answers are left
--    out. The old engine never stored the two checks an application had to
--    pass before it could be sent at all (18 or over, and the trustee rules
--    confirmed), so every moved application records both as answered yes.
--    It never recorded which outcome it told either, so a told application
--    keeps the `received` stage, with its decision dated when the outcome was
--    told: its deletion date is unchanged and staff can still record the
--    outcome.
-- 4. The old tables go: `form_drafts`, `form_submissions`, `form_versions`,
--    `forms`, and the tables before them, `hello_messages` and
--    `applications`, with their triggers and indexes. Their foreign keys
--    point at each other, so they are checked when the migration commits,
--    when none is left. `defer_foreign_keys` is left on to the end, so a
--    foreign key still broken then fails the migration (Nadia, #194).
--
-- This can't be undone by a later migration: the old tables and the copies
-- in them are gone. On live, the only way back is a Time Travel restore of
-- the whole database, which is the founder's alone and would also roll back
-- safeguarding items and every response received since. The founder agreed
-- to the drop on #194 (15 December 2026).
--
-- Kept: `email_log`, which the email sender writes, and `audit_log`, whose
-- entries about the old tables stay until their own deletion dates (its
-- checks still allow them). Items already handed over to safeguarding stay in
-- `safeguarding_items` as they were.

PRAGMA defer_foreign_keys = on;

CREATE TABLE forms_copy_check (unknown_answers INTEGER NOT NULL CHECK (unknown_answers = 0)) STRICT;

INSERT INTO forms_copy_check (unknown_answers)
SELECT count(*)
FROM form_submissions AS s
WHERE s.form_id NOT IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4')
   OR length(s.submission_id) <> 36
   OR EXISTS (
     SELECT 1 FROM json_each(s.answers) AS a
     WHERE CASE s.form_id
       WHEN '16965810-dfdb-40b3-a137-a9cc2e79392b' THEN
         NOT (a.key = 'message' AND a.type = 'text')
       ELSE NOT (
         (a.key = 'over_18' AND a.value = 'yes')
         OR (a.key = 'connection_to_founders'
             AND a.value IN ('no', 'friend_or_acquaintance', 'not_sure'))
         OR (a.key = 'trustee_rules_confirmed' AND a.value = 'yes')
         OR (a.key IN ('why_trustee', 'experience') AND a.type IN ('text', 'null'))
       )
     END
   );

DROP TABLE forms_copy_check;

INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
SELECT id, slug, status, 1, created_at, 'migration'
FROM forms
WHERE id IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4');

INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
VALUES ('4af962ed-42d4-45b0-8315-f8490e2e470d', '16965810-dfdb-40b3-a137-a9cc2e79392b', 'published', 1,
  '{"format":1,"presentation":{"title":"Say hello","introduction":"Questions, ideas, or just curious? A real person reads every message and replies within a week.","submitLabel":"Send message","confirmation":"Thanks. Your message is with us. We reply within a week, to the email address you gave."},"pages":[{"id":"write","title":"Write to us","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your name or your community name.","required":true,"dataClass":"personal","validation":[{"rule":"maxLength","value":60}]},{"kind":"respondent","id":"respondent","label":"Email address","help":"So we can reply. We won''t use it for anything else."},{"kind":"question","id":"message","key":"message","type":"text.long","label":"Your message","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]}]}]}',
  '{"purpose":"say_hello","readers":["central_team","secretary"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration');

INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
VALUES ('4b42992d-f714-4f79-bdb2-096d9cb1f543', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4', 'published', 1,
  '{"format":1,"presentation":{"title":"Apply to be a founding trustee","introduction":"This takes about five minutes. We only ask what we need to get in touch and have a first chat.","submitLabel":"Send my application","confirmation":"Thanks for applying. We will reply by email to arrange a chat. Nothing is decided yet.","progress":true},"pages":[{"id":"checks","title":"A few checks first","items":[{"kind":"question","id":"over_18","key":"over_18","type":"yesno","label":"Are you 18 or over?","required":true,"dataClass":"internal"},{"kind":"question","id":"connection","key":"connection_to_founders","type":"choice.single","label":"Are you connected to anyone already on the founding team?","help":"Trustees, including the treasurer and safeguarding lead, need to be independent of each other. Roles that aren''t trustee roles, like the artists and pilot group leads, don''t have this rule.","required":true,"dataClass":"internal","options":[{"id":"no","label":"No"},{"id":"related","label":"Yes: we''re related, in a relationship, or live together"},{"id":"friend","label":"Yes: we''re friends, or know each other"},{"id":"not_sure","label":"Not sure"}]},{"kind":"content","id":"friend_note","text":"That''s fine. Trustees who know each other say so to the rest of the board, and step out of any decision where it could matter.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"friend"}}},{"kind":"content","id":"not_sure_note","text":"That''s fine. Carry on, and we''ll talk it through when we chat.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"not_sure"}}},{"kind":"question","id":"rules","key":"trustee_rules_confirmed","type":"consent","label":"I''ve read the Charity Commission''s rules on who can''t be a trustee, and as far as I know none apply to me.","help":"Read the rules on GOV.UK: https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions","required":true,"dataClass":"internal"}],"routes":[{"when":{"left":{"answer":"over_18"},"op":"is","right":{"value":false}},"to":{"ending":"under_18"}},{"when":{"left":{"answer":"connection"},"op":"is","right":{"option":"related"}},"to":{"ending":"not_independent"}}]},{"id":"about_you","title":"About you","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your community name is fine. We don''t need your legal name at this stage.","required":true,"dataClass":"personal","validation":[{"rule":"maxLength","value":60}]},{"kind":"respondent","id":"respondent","label":"Your email address","help":"We''ll only use it to reply about your application."}]},{"id":"answers","title":"Your answers","items":[{"kind":"question","id":"why","key":"why_trustee","type":"text.long","label":"Why would you like to be a trustee?","help":"A few sentences is plenty. There''s no right answer.","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"question","id":"experience","key":"experience","type":"text.long","label":"Anything you''ve done that feels relevant? (optional)","help":"Committees, clubs, looking after money, moderating a server. Nothing is fine too.","dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"content","id":"dbs_note","text":"This role needs a basic DBS check, which we arrange and pay for. If our checking body confirms the role is eligible for an enhanced check, we''ll arrange that instead. Something on your record doesn''t automatically rule you out; we''d talk it through in confidence. We never keep a copy of the certificate, only that we saw it, the date and the outcome."}]}],"endings":[{"id":"under_18","title":"Trustees need to be 18 or over","message":"Thanks for wanting to help. Trustees need to be 18 or over, so we can''t take an application. We haven''t kept anything you told us.","submits":false},{"id":"not_independent","title":"Trustees need to be independent of each other","message":"Thanks for wanting to help. Trustees need to be independent of each other, so we can''t take this application. We haven''t kept anything you told us. Other volunteer roles don''t have this rule.","submits":false}],"workflow":{"stages":[{"key":"received","name":"Received","kind":"pending"},{"key":"chatting","name":"Having a chat","kind":"in_review"},{"key":"appointed","name":"Appointed","kind":"approved"},{"key":"not_taken","name":"Not taken forward","kind":"declined"}],"transitions":[{"key":"chat","from":"received","to":"chatting","label":"Arrange a chat","who":"staff"},{"key":"appoint","from":"chatting","to":"appointed","label":"Appoint","who":"staff","needsReason":true},{"key":"decline","from":"chatting","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true},{"key":"decline_early","from":"received","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true}]}}',
  '{"purpose":"trustee_application","readers":["secretary","safeguarding_lead","chair"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration');

INSERT INTO forms_responses (
  id, submission_id, form_id, version_id, locale, address, stage,
  received_at, decided_at, replied_at, outcome_told_at, delete_after
)
SELECT s.id, s.submission_id, s.form_id, v.id, 'en-GB', s.email, 'received',
       s.received_at, s.outcome_told_at, s.replied_at, s.outcome_told_at, s.delete_after
FROM form_submissions AS s
JOIN forms_versions AS v ON v.form_id = s.form_id AND v.number = 1;

INSERT INTO forms_answers (response_id, field_id, data_class, value)
SELECT s.id, 'call_name', 'personal', json_quote(s.call_name)
FROM form_submissions AS s;

INSERT INTO forms_answers (response_id, field_id, data_class, value)
SELECT s.id,
       CASE a.key
         WHEN 'connection_to_founders' THEN 'connection'
         WHEN 'trustee_rules_confirmed' THEN 'rules'
         WHEN 'why_trustee' THEN 'why'
         ELSE a.key
       END,
       CASE WHEN a.key IN ('message', 'why_trustee', 'experience') THEN 'free-text' ELSE 'internal' END,
       CASE a.key
         WHEN 'over_18' THEN 'true'
         WHEN 'trustee_rules_confirmed' THEN 'true'
         WHEN 'connection_to_founders' THEN json_quote(CASE a.value
           WHEN 'friend_or_acquaintance' THEN 'friend'
           ELSE a.value
         END)
         ELSE json_quote(a.value)
       END
FROM form_submissions AS s
JOIN json_each(s.answers) AS a
WHERE a.type <> 'null' AND NOT (a.type = 'text' AND trim(a.value) = '');

INSERT INTO forms_answers (response_id, field_id, data_class, value)
SELECT s.id, c.field, 'internal', 'true'
FROM form_submissions AS s
JOIN (SELECT 'over_18' AS field UNION ALL SELECT 'rules') AS c
WHERE s.form_id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
ON CONFLICT (response_id, field_id) DO NOTHING;

UPDATE forms_forms
SET response_count = (SELECT count(*) FROM forms_responses WHERE form_id = forms_forms.id)
WHERE id IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4');

DROP TRIGGER IF EXISTS hello_messages_copy_to_form_submissions;
DROP TRIGGER IF EXISTS applications_copy_to_form_submissions;
DROP TRIGGER IF EXISTS hello_messages_delete_copy;
DROP TRIGGER IF EXISTS applications_delete_copy;
DROP TRIGGER IF EXISTS form_versions_no_update;
DROP TRIGGER IF EXISTS form_versions_no_delete;

DROP TABLE form_drafts;
DROP TABLE form_submissions;
DROP TABLE forms;
DROP TABLE form_versions;
DROP TABLE hello_messages;
DROP TABLE applications;

