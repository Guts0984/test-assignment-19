-- A token may be exchanged more than once while none of the tokens given for it was used:
-- the answer was lost. Each remembers what it was given for.
ALTER TABLE refresh_tokens
  ADD COLUMN parent_id bigint REFERENCES refresh_tokens (id) ON DELETE CASCADE;
UPDATE refresh_tokens child SET parent_id = parent.id
  FROM refresh_tokens parent WHERE parent.replaced_by = child.id;
ALTER TABLE refresh_tokens DROP COLUMN replaced_by;
CREATE INDEX refresh_tokens_parent ON refresh_tokens (parent_id);
