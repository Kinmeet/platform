-- Say hello and the founding-trustee application work as they did before the
-- forms engine port again (#312), using what the engine gained in #306 and
-- #311. Each form gets a published version 2 whose definition and settings
-- are `shared/forms/seeds/say-hello.ts` and `trustee-application.ts`, word for
-- word (a unit test holds them equal), and its version 1 is superseded.
--
-- What changes, on both forms: the call name asks the browser for a nickname,
-- not a full name, and says in the old words what is missing when it is left
-- empty. On the trustee application: a "check and send" step before sending,
-- the GOV.UK rules as a link under a "Trustee rules" heading instead of an
-- address in the help text, and the old words for each required answer left
-- out. Settings are unchanged, so purpose, readers and retention stay the same.
--
-- Only a form still on the version 1 that 0011 stored is changed: its live
-- version is 1 and that exact row, by its fixed id, is still the published
-- one. A form an admin has already published again, and a database without
-- the form, are left alone, and every statement below does nothing for them.
-- A draft an admin is working on stays a draft.
--
-- For each form, in order:
-- 1. Insert version 2 as published, only if the guard above holds.
-- 2. Supersede version 1, only if that version 2 now exists.
-- 3. Point the form at version 2, only if it still points at version 1 and
--    version 2 is published.
-- Responses already received keep pointing at version 1, as with any publish.
-- The ids are fixed, so the migration does the same on every database. As in
-- 0011, the editor and publisher are the system value 'migration', never a
-- person. Holds admin-written text only: no personal data.
--
-- Two things this migration does on purpose, so nobody wonders later:
-- - It skips the admin publish flow, as 0011 did. Through that flow the
--   trustee application's new link would need a second approver; reviewing
--   this migration (#330) is that second look. It writes no `audit_log` row
--   either: this file is the record.
-- - An admin's draft started from version 1 is left alone. If one is
--   published later it replaces version 2 and drops what this adds, so
--   start any new draft from version 2.

-- Say hello.
INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
SELECT '91f140f4-a3a7-4d83-b1c3-798286b3b0fb', '16965810-dfdb-40b3-a137-a9cc2e79392b', 'published', 2,
  '{"format":1,"presentation":{"title":"Say hello","introduction":"Questions, ideas, or just curious? A real person reads every message and replies within a week.","submitLabel":"Send message","confirmation":"Thanks. Your message is with us. We reply within a week, to the email address you gave."},"pages":[{"id":"write","title":"Write to us","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your name or your community name.","required":true,"requiredMessage":"Tell us what to call you. A community name is fine.","dataClass":"personal","validation":[{"rule":"maxLength","value":60}],"autocomplete":"nickname"},{"kind":"respondent","id":"respondent","label":"Email address","help":"So we can reply. We won''t use it for anything else."},{"kind":"question","id":"message","key":"message","type":"text.long","label":"Your message","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]}]}]}',
  '{"purpose":"say_hello","readers":["central_team","secretary"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration'
WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND live_version = 1)
  AND EXISTS (
    SELECT 1 FROM forms_versions
    WHERE id = '4af962ed-42d4-45b0-8315-f8490e2e470d' AND form_id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND state = 'published' AND number = 1
  );

UPDATE forms_versions SET state = 'superseded'
WHERE id = '4af962ed-42d4-45b0-8315-f8490e2e470d' AND state = 'published'
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb' AND state = 'published');

UPDATE forms_forms SET live_version = 2
WHERE id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND live_version = 1
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb' AND state = 'published');

-- The trustee application.
INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
SELECT '8d2aac26-17ee-40d2-b1b7-b08feffbfd61', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4', 'published', 2,
  '{"format":1,"presentation":{"title":"Apply to be a founding trustee","introduction":"This takes about five minutes. We only ask what we need to get in touch and have a first chat.","submitLabel":"Send my application","confirmation":"Thanks for applying. We will reply by email to arrange a chat. Nothing is decided yet.","progress":true,"review":true},"pages":[{"id":"checks","title":"A few checks first","items":[{"kind":"question","id":"over_18","key":"over_18","type":"yesno","label":"Are you 18 or over?","required":true,"requiredMessage":"Choose an answer to carry on.","dataClass":"internal"},{"kind":"question","id":"connection","key":"connection_to_founders","type":"choice.single","label":"Are you connected to anyone already on the founding team?","help":"Trustees, including the treasurer and safeguarding lead, need to be independent of each other. Roles that aren''t trustee roles, like the artists and pilot group leads, don''t have this rule.","required":true,"dataClass":"internal","options":[{"id":"no","label":"No"},{"id":"related","label":"Yes: we''re related, in a relationship, or live together"},{"id":"friend","label":"Yes: we''re friends, or know each other"},{"id":"not_sure","label":"Not sure"}],"requiredMessage":"Choose an answer to carry on."},{"kind":"content","id":"friend_note","text":"That''s fine. Trustees who know each other say so to the rest of the board, and step out of any decision where it could matter.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"friend"}}},{"kind":"content","id":"not_sure_note","text":"That''s fine. Carry on, and we''ll talk it through when we chat.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"not_sure"}}},{"kind":"question","id":"rules","key":"trustee_rules_confirmed","type":"consent","heading":"Trustee rules","label":"I''ve read the Charity Commission''s rules on who can''t be a trustee, and as far as I know none apply to me.","link":{"href":"https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions","label":"Read the rules on GOV.UK"},"required":true,"requiredMessage":"Tick the box to confirm, or go back if one of the rules applies to you.","dataClass":"internal"}],"routes":[{"when":{"left":{"answer":"over_18"},"op":"is","right":{"value":false}},"to":{"ending":"under_18"}},{"when":{"left":{"answer":"connection"},"op":"is","right":{"option":"related"}},"to":{"ending":"not_independent"}}]},{"id":"about_you","title":"About you","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your community name is fine. We don''t need your legal name at this stage.","required":true,"requiredMessage":"Tell us what to call you. A community name is fine.","dataClass":"personal","validation":[{"rule":"maxLength","value":60}],"autocomplete":"nickname"},{"kind":"respondent","id":"respondent","label":"Your email address","help":"We''ll only use it to reply about your application."}]},{"id":"answers","title":"Your answers","items":[{"kind":"question","id":"why","key":"why_trustee","type":"text.long","label":"Why would you like to be a trustee?","help":"A few sentences is plenty. There''s no right answer.","required":true,"requiredMessage":"Answer this question to carry on. A few sentences is plenty.","dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"question","id":"experience","key":"experience","type":"text.long","label":"Anything you''ve done that feels relevant? (optional)","help":"Committees, clubs, looking after money, moderating a server. Nothing is fine too.","dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"content","id":"dbs_note","text":"This role needs a basic DBS check, which we arrange and pay for. If our checking body confirms the role is eligible for an enhanced check, we''ll arrange that instead. Something on your record doesn''t automatically rule you out; we''d talk it through in confidence. We never keep a copy of the certificate, only that we saw it, the date and the outcome."}]}],"endings":[{"id":"under_18","title":"Trustees need to be 18 or over","message":"Thanks for wanting to help. Trustees need to be 18 or over, so we can''t take an application. We haven''t kept anything you told us.","submits":false},{"id":"not_independent","title":"Trustees need to be independent of each other","message":"Thanks for wanting to help. Trustees need to be independent of each other, so we can''t take this application. We haven''t kept anything you told us. Other volunteer roles don''t have this rule.","submits":false}],"workflow":{"stages":[{"key":"received","name":"Received","kind":"pending"},{"key":"chatting","name":"Having a chat","kind":"in_review"},{"key":"appointed","name":"Appointed","kind":"approved"},{"key":"not_taken","name":"Not taken forward","kind":"declined"}],"transitions":[{"key":"chat","from":"received","to":"chatting","label":"Arrange a chat","who":"staff"},{"key":"appoint","from":"chatting","to":"appointed","label":"Appoint","who":"staff","needsReason":true},{"key":"decline","from":"chatting","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true},{"key":"decline_early","from":"received","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true}]}}',
  '{"purpose":"trustee_application","readers":["secretary","safeguarding_lead","chair"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration'
WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4' AND live_version = 1)
  AND EXISTS (
    SELECT 1 FROM forms_versions
    WHERE id = '4b42992d-f714-4f79-bdb2-096d9cb1f543' AND form_id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4' AND state = 'published' AND number = 1
  );

UPDATE forms_versions SET state = 'superseded'
WHERE id = '4b42992d-f714-4f79-bdb2-096d9cb1f543' AND state = 'published'
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '8d2aac26-17ee-40d2-b1b7-b08feffbfd61' AND state = 'published');

UPDATE forms_forms SET live_version = 2
WHERE id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4' AND live_version = 1
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '8d2aac26-17ee-40d2-b1b7-b08feffbfd61' AND state = 'published');
