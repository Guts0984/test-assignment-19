-- A retried "create group" request returns the group it already created.
ALTER TABLE chats ADD COLUMN creation_key text;
CREATE UNIQUE INDEX chats_creation_key ON chats (creation_key);
