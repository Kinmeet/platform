-- Casework for the acting safeguarding lead (the founder's choice of design D, 16 December 2026).
--
-- Two small tables beside the interim store, under the same rules (safeguarding data rule, #95):
--
-- * `safeguarding_status`: where each item is up to (new, being handled, closed). The lead sets
--   it. It holds only the item's id, the stage and when it changed, so the board's numbers
--   (SG6: anonymised numbers only) can be counted without the key. Nothing in it identifies
--   anyone. An item with no row is new.
-- * `safeguarding_notes`: what the lead did, as notes added one by one. Each note is sealed in the
--   Worker with the safeguarding key, like the items, with who wrote it inside the ciphertext.
--   Notes are added, never changed or deleted.
--
-- Neither table is touched by the deletion job: they are kept with the items by the
-- safeguarding rules (area 2), and move with them at the M2c sunset. Both name the item by its
-- id only. Changing a status and adding a note are audited, under two new actions.

CREATE TABLE safeguarding_status (
  item_id TEXT PRIMARY KEY NOT NULL REFERENCES safeguarding_items (id),
  status TEXT NOT NULL CHECK (status IN ('new', 'handling', 'closed')),
  changed_at INTEGER NOT NULL
) STRICT;

CREATE TRIGGER safeguarding_status_no_delete BEFORE DELETE ON safeguarding_status
BEGIN
  SELECT RAISE(ABORT, 'safeguarding_status_no_delete');
END;

CREATE TRIGGER safeguarding_status_same_item BEFORE UPDATE ON safeguarding_status
WHEN NEW.item_id IS NOT OLD.item_id
BEGIN
  SELECT RAISE(ABORT, 'safeguarding_status_same_item');
END;

CREATE TABLE safeguarding_notes (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES safeguarding_items (id),
  key_version INTEGER NOT NULL CHECK (key_version BETWEEN 1 AND 999999),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  -- At least the 16-byte authentication tag.
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) > 16),
  added_at INTEGER NOT NULL
) STRICT;

CREATE INDEX safeguarding_notes_item ON safeguarding_notes (item_id, added_at);

CREATE TRIGGER safeguarding_notes_no_delete BEFORE DELETE ON safeguarding_notes
BEGIN
  SELECT RAISE(ABORT, 'safeguarding_notes_insert_only');
END;

-- As for the items, the only change allowed is re-sealing a note under a newer key, for a key
-- rotation (docs/runbooks/rotate-safeguarding-key.md).
CREATE TRIGGER safeguarding_notes_no_update BEFORE UPDATE ON safeguarding_notes
WHEN NEW.id IS NOT OLD.id
  OR NEW.item_id IS NOT OLD.item_id
  OR NEW.added_at IS NOT OLD.added_at
  OR NEW.key_version <= OLD.key_version
BEGIN
  SELECT RAISE(ABORT, 'safeguarding_notes_insert_only');
END;

INSERT INTO audit_actions (action, target_table, needs_target) VALUES
  ('set_safeguarding_status', 'safeguarding_items', 1),
  ('add_safeguarding_note', 'safeguarding_items', 1);
