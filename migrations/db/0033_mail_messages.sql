-- Mail the platform sends and, later, receives for a shared address, starting with replies to say
-- hello messages from hello@ (the founder, 16 December 2026: the platform sends replies and keeps
-- their text, so a conversation is in one place, and is ready for all of Kinmeet mail to move
-- in; ADR-0022, #396). Plan 08 chunk 3.
--
-- Personal data: `body` is the text we wrote, sealed in the standard tier (ADR-0015) at
-- `mail_messages:<id>:body`. Nothing else names the person: the address it went to stays sealed on
-- the response, and the provider's id is Cloudflare's own. A message about a form response goes
-- with that response: deleted by the cascade, and by the daily job when the response's date
-- passes. Its own `delete_after` is set when it is stored and moved on with the response's, so a
-- message that outlives its response can't stay for ever either.
CREATE TABLE mail_messages (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  -- The shared address's key, such as `hello` for hello@. Keys are lower case letters, digits and
  -- hyphens, so a new address needs no table rebuild.
  mailbox TEXT NOT NULL CHECK (
    length(mailbox) BETWEEN 1 AND 64 AND mailbox GLOB '[a-z]*' AND mailbox NOT GLOB '*[^a-z0-9-]*'
  ),
  direction TEXT NOT NULL CHECK (direction IN ('out', 'in')),
  response_id TEXT REFERENCES forms_responses (id) ON DELETE CASCADE,
  -- Sealed: `v<n>.` and the envelope (ADR-0015). Never in clear.
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 60000),
  -- Who sent it (`mail:<subject>` or `person:<id>`), for a message we sent.
  actor TEXT CHECK (actor IS NULL OR length(actor) BETWEEN 1 AND 128),
  -- The id Cloudflare gave the send, kept to trace a delivery problem.
  provider_id TEXT CHECK (provider_id IS NULL OR length(provider_id) BETWEEN 1 AND 255),
  at INTEGER NOT NULL,
  -- When it was confirmed: for a reply we send, when the send worked and was recorded; for one
  -- that comes in, when it arrived. A reply is claimed before it is sent, to hold its place under
  -- the hourly limit, with no `sent_at` and a deletion date a few minutes away. Until it is
  -- confirmed it is never shown or handed over, and if the send never finishes (a closed tab, a
  -- cancelled request) the daily job deletes it (Nadia and Ezra, #411).
  sent_at INTEGER CHECK (sent_at IS NULL OR sent_at >= at),
  delete_after INTEGER NOT NULL CHECK (delete_after > at)
) STRICT;

CREATE INDEX mail_messages_response ON mail_messages (response_id, at);
CREATE INDEX mail_messages_delete_after ON mail_messages (delete_after);

-- Sending a reply is audited against the response, as marking one replied is (ADR-0019).
INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('send_reply', 'forms_responses', 1);
