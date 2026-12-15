-- Say hello and the founding-trustee application move onto the fuller forms
-- engine (ADR-0011 phase 4, #173), at the same addresses: /say-hello and
-- /roles/trustee/apply. Each becomes a `forms_forms` form with the same id as
-- its ADR-0010 form, and a published version 1 whose definition and settings
-- are `shared/forms/seeds/say-hello.ts` and `trustee-application.ts`, word for
-- word (a unit test holds them equal). Each keeps its old form's status, so a
-- closed form stays closed.
--
-- Every stored answer is then copied from `form_submissions`, keeping the
-- response's `id`, `submission_id`, `received_at`, `replied_at`,
-- `outcome_told_at` and `delete_after` exactly as they are, so nobody's data
-- is kept a day longer and the ids that `audit_log` and `safeguarding_items`
-- hold still match. The call name becomes the `call_name` answer and the
-- email the response's address; the other answers move to the new question
-- ids (`connection_to_founders` to `connection`, with its choices renamed;
-- `trustee_rules_confirmed` to `rules`; `why_trustee` to `why`; yes and no
-- to true and false). The old engine never recorded which outcome it told, so
-- a told application keeps its stage of `received`, with its decision dated
-- when the outcome was told: its deletion date is unchanged and staff can
-- still record the outcome.
--
-- Nothing is deleted: the old tables keep their rows until the next phase
-- removes them, and it copies again first. Every insert skips a row that is
-- already there, so this can safely run again. If any stored answer is one
-- this copy does not know, the migration stops before it starts, rather than
-- copy part of a response.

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
         (a.key = 'over_18' AND a.value IN ('yes', 'no'))
         OR (a.key = 'connection_to_founders'
             AND a.value IN ('no', 'related_or_household', 'friend_or_acquaintance', 'not_sure'))
         OR (a.key = 'trustee_rules_confirmed' AND a.value = 'yes')
         OR (a.key IN ('why_trustee', 'experience') AND a.type IN ('text', 'null'))
       )
     END
   );

DROP TABLE forms_copy_check;

INSERT INTO forms_forms (id, slug, status, live_version, created_at, created_by)
SELECT id, slug, status, 1, created_at, 'migration'
FROM forms
WHERE id IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4')
ON CONFLICT DO NOTHING;

INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
SELECT '4af962ed-42d4-45b0-8315-f8490e2e470d', id, 'published', 1,
  '{"format":1,"presentation":{"title":"Say hello","introduction":"Questions, ideas, or just curious? A real person reads every message and replies within a week.","submitLabel":"Send message","confirmation":"Thanks. Your message is with us. We reply within a week, to the email address you gave."},"pages":[{"id":"write","title":"Write to us","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your name or your community name.","required":true,"dataClass":"personal","validation":[{"rule":"maxLength","value":60}]},{"kind":"respondent","id":"respondent","label":"Email address","help":"So we can reply. We won''t use it for anything else."},{"kind":"question","id":"message","key":"message","type":"text.long","label":"Your message","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]}]}]}',
  '{"purpose":"say_hello","readers":["central_team","secretary"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration'
FROM forms_forms WHERE id = '16965810-dfdb-40b3-a137-a9cc2e79392b'
ON CONFLICT DO NOTHING;

INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
SELECT '4b42992d-f714-4f79-bdb2-096d9cb1f543', id, 'published', 1,
  '{"format":1,"presentation":{"title":"Apply to be a founding trustee","introduction":"This takes about five minutes. We only ask what we need to get in touch and have a first chat.","submitLabel":"Send my application","confirmation":"Thanks for applying. We will reply by email to arrange a chat. Nothing is decided yet.","progress":true},"pages":[{"id":"checks","title":"A few checks first","items":[{"kind":"question","id":"over_18","key":"over_18","type":"yesno","label":"Are you 18 or over?","required":true,"dataClass":"internal"},{"kind":"question","id":"connection","key":"connection_to_founders","type":"choice.single","label":"Are you connected to anyone already on the founding team?","help":"Trustees, including the treasurer and safeguarding lead, need to be independent of each other. Roles that aren''t trustee roles, like the artists and pilot group leads, don''t have this rule.","required":true,"dataClass":"internal","options":[{"id":"no","label":"No"},{"id":"related","label":"Yes: we''re related, in a relationship, or live together"},{"id":"friend","label":"Yes: we''re friends, or know each other"},{"id":"not_sure","label":"Not sure"}]},{"kind":"content","id":"friend_note","text":"That''s fine. Trustees who know each other say so to the rest of the board, and step out of any decision where it could matter.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"friend"}}},{"kind":"content","id":"not_sure_note","text":"That''s fine. Carry on, and we''ll talk it through when we chat.","visibleWhen":{"left":{"answer":"connection"},"op":"is","right":{"option":"not_sure"}}},{"kind":"question","id":"rules","key":"trustee_rules_confirmed","type":"consent","label":"I''ve read the Charity Commission''s rules on who can''t be a trustee, and as far as I know none apply to me.","help":"Read the rules on GOV.UK: https://www.gov.uk/guidance/automatic-disqualification-rules-for-charity-trustees-and-charity-senior-positions","required":true,"dataClass":"internal"}],"routes":[{"when":{"left":{"answer":"over_18"},"op":"is","right":{"value":false}},"to":{"ending":"under_18"}},{"when":{"left":{"answer":"connection"},"op":"is","right":{"option":"related"}},"to":{"ending":"not_independent"}}]},{"id":"about_you","title":"About you","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your community name is fine. We don''t need your legal name at this stage.","required":true,"dataClass":"personal","validation":[{"rule":"maxLength","value":60}]},{"kind":"respondent","id":"respondent","label":"Your email address","help":"We''ll only use it to reply about your application."}]},{"id":"answers","title":"Your answers","items":[{"kind":"question","id":"why","key":"why_trustee","type":"text.long","label":"Why would you like to be a trustee?","help":"A few sentences is plenty. There''s no right answer.","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"question","id":"experience","key":"experience","type":"text.long","label":"Anything you''ve done that feels relevant? (optional)","help":"Committees, clubs, looking after money, moderating a server. Nothing is fine too.","dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]},{"kind":"content","id":"dbs_note","text":"This role needs a basic DBS check, which we arrange and pay for. If our checking body confirms the role is eligible for an enhanced check, we''ll arrange that instead. Something on your record doesn''t automatically rule you out; we''d talk it through in confidence. We never keep a copy of the certificate, only that we saw it, the date and the outcome."}]}],"endings":[{"id":"under_18","title":"Trustees need to be 18 or over","message":"Thanks for wanting to help. Trustees need to be 18 or over, so we can''t take an application. We haven''t kept anything you told us.","submits":false},{"id":"not_independent","title":"Trustees need to be independent of each other","message":"Thanks for wanting to help. Trustees need to be independent of each other, so we can''t take this application. We haven''t kept anything you told us. Other volunteer roles don''t have this rule.","submits":false}],"workflow":{"stages":[{"key":"received","name":"Received","kind":"pending"},{"key":"chatting","name":"Having a chat","kind":"in_review"},{"key":"appointed","name":"Appointed","kind":"approved"},{"key":"not_taken","name":"Not taken forward","kind":"declined"}],"transitions":[{"key":"chat","from":"received","to":"chatting","label":"Arrange a chat","who":"staff"},{"key":"appoint","from":"chatting","to":"appointed","label":"Appoint","who":"staff","needsReason":true},{"key":"decline","from":"chatting","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true},{"key":"decline_early","from":"received","to":"not_taken","label":"Do not take forward","who":"staff","needsReason":true}]}}',
  '{"purpose":"trustee_application","readers":["secretary","safeguarding_lead","chair"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration'
FROM forms_forms WHERE id = '2568c14e-88bd-44c0-b3e2-ca7655c72fc4'
ON CONFLICT DO NOTHING;

INSERT INTO forms_responses (
  id, submission_id, form_id, version_id, locale, address, stage,
  received_at, decided_at, replied_at, outcome_told_at, delete_after
)
SELECT s.id, s.submission_id, s.form_id, v.id, 'en-GB', s.email, 'received',
       s.received_at, s.outcome_told_at, s.replied_at, s.outcome_told_at, s.delete_after
FROM form_submissions AS s
JOIN forms_versions AS v ON v.form_id = s.form_id AND v.number = 1
WHERE s.form_id IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4')
ON CONFLICT DO NOTHING;

INSERT INTO forms_answers (response_id, field_id, data_class, value)
SELECT s.id, 'call_name', 'personal', json_quote(s.call_name)
FROM form_submissions AS s
JOIN forms_responses AS r ON r.id = s.id
WHERE true
ON CONFLICT DO NOTHING;

INSERT INTO forms_answers (response_id, field_id, data_class, value)
SELECT s.id,
       CASE a.key
         WHEN 'over_18' THEN 'over_18'
         WHEN 'connection_to_founders' THEN 'connection'
         WHEN 'trustee_rules_confirmed' THEN 'rules'
         WHEN 'why_trustee' THEN 'why'
         ELSE a.key
       END,
       CASE WHEN a.key IN ('message', 'why_trustee', 'experience') THEN 'free-text' ELSE 'internal' END,
       CASE a.key
         WHEN 'over_18' THEN CASE a.value WHEN 'yes' THEN 'true' ELSE 'false' END
         WHEN 'trustee_rules_confirmed' THEN 'true'
         WHEN 'connection_to_founders' THEN json_quote(CASE a.value
           WHEN 'related_or_household' THEN 'related'
           WHEN 'friend_or_acquaintance' THEN 'friend'
           ELSE a.value
         END)
         ELSE json_quote(a.value)
       END
FROM form_submissions AS s
JOIN forms_responses AS r ON r.id = s.id
JOIN json_each(s.answers) AS a
WHERE a.type <> 'null' AND NOT (a.type = 'text' AND trim(a.value) = '')
ON CONFLICT DO NOTHING;

UPDATE forms_forms
SET response_count = (SELECT count(*) FROM forms_responses WHERE form_id = forms_forms.id)
WHERE id IN ('16965810-dfdb-40b3-a137-a9cc2e79392b', '2568c14e-88bd-44c0-b3e2-ca7655c72fc4');
