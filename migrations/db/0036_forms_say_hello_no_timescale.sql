-- Say hello stops promising a reply "within a week" (B30, the founder's UX review, December
-- 2026): its introduction and its thank-you said so, and the sent page now says how a reply comes
-- instead, with no timescale. This publishes version 3, whose definition and settings are
-- `shared/forms/seeds/say-hello.ts` word for word (a unit test holds them equal), and supersedes
-- version 2. Nothing else in the form changes, and its settings, so purpose, readers and
-- retention, stay the same.
--
-- Only a say hello still on the version 2 that 0020 stored is changed: its live version is 2 and
-- that exact row, by its fixed id, is still the published one. A say hello the founder has already
-- published again, and a database without the form, are left alone, and every statement below
-- does nothing for them. A draft the founder is working on stays a draft.
--
-- As 0020 does, in order:
-- 1. Insert version 3 as published, only if the guard above holds.
-- 2. Supersede version 2, only if that version 3 now exists.
-- 3. Point the form at version 3, only if it still points at version 2 and version 3 is published.
-- Messages already received keep pointing at the version they were sent on. The ids are fixed, so
-- the migration does the same on every database. The editor and publisher are the system value
-- 'migration', never a person, and, as in 0011 and 0020, the admin publish flow and its
-- `audit_log` row are skipped: this file is the record. Holds admin-written text only: no
-- personal data. A draft started from version 2 and published later would bring the timescale
-- back, so start any new draft from version 3.

INSERT INTO forms_versions (
  id, form_id, state, number, definition, settings, edited_at, edited_by, published_at, published_by
)
SELECT '07c3c84d-b0eb-40d8-9d14-91c3eea702bb', '16965810-dfdb-40b3-a137-a9cc2e79392b', 'published', 3,
  '{"format":1,"presentation":{"title":"Say hello","introduction":"Questions, ideas, or just curious? A real person reads every message.","submitLabel":"Send message","confirmation":"Thanks. Your message is with us."},"pages":[{"id":"write","title":"Write to us","items":[{"kind":"question","id":"call_name","key":"call_name","type":"text.short","label":"What should we call you?","help":"Your name or your community name.","required":true,"requiredMessage":"Tell us what to call you. A community name is fine.","dataClass":"personal","validation":[{"rule":"maxLength","value":60}],"autocomplete":"nickname"},{"kind":"respondent","id":"respondent","label":"Email address","help":"So we can reply. We won''t use it for anything else."},{"kind":"question","id":"message","key":"message","type":"text.long","label":"Your message","required":true,"dataClass":"free-text","validation":[{"rule":"maxLength","value":2000}]}]}]}',
  '{"purpose":"say_hello","readers":["central_team","secretary"],"audience":"anyone"}',
  unixepoch(), 'migration', unixepoch(), 'migration'
WHERE EXISTS (SELECT 1 FROM forms_forms WHERE id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND live_version = 2)
  AND EXISTS (
    SELECT 1 FROM forms_versions
    WHERE id = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb' AND form_id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND state = 'published' AND number = 2
  );

UPDATE forms_versions SET state = 'superseded'
WHERE id = '91f140f4-a3a7-4d83-b1c3-798286b3b0fb' AND state = 'published'
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '07c3c84d-b0eb-40d8-9d14-91c3eea702bb' AND state = 'published');

UPDATE forms_forms SET live_version = 3
WHERE id = '16965810-dfdb-40b3-a137-a9cc2e79392b' AND live_version = 2
  AND EXISTS (SELECT 1 FROM forms_versions WHERE id = '07c3c84d-b0eb-40d8-9d14-91c3eea702bb' AND state = 'published');
