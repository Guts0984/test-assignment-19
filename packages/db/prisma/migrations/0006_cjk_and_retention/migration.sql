-- Chinese, Japanese and Korean are written without spaces: every ending of such a run
-- is stored, so that a prefix search finds any part of it. Rewrites `messages`, which
-- locks the table: several minutes for ten million rows, instant on an empty database.
-- PL/pgSQL keeps its plans for the session: as one SQL query this was planned, and
-- compiled by JIT, again for every row.
CREATE OR REPLACE FUNCTION search_vector(content text) RETURNS tsvector
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  word   text;
  stored text[] := '{}';
BEGIN
  FOREACH word IN ARRAY regexp_split_to_array(
    replace(lower(normalize(coalesce(content, ''), NFC) COLLATE "und-x-icu"), 'ς', 'σ'),
    '[\u0001-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00A9\u00AB-\u00B1\u00B4\u00B6-\u00B8\u00BB\u00BF\u00D7\u00F7\u037E\u0387\u055A-\u055F\u0589\u05BE\u060C\u061B\u061F\u0964\u0965\u0E4F\u1680\u2000-\u2BFF\u2E00-\u2E7F\u3000-\u3004\u3008-\u3020\u302A-\u3030\u3036\u3037\u303D-\u303F\uFE00-\uFE6F\uFEFF\uFF00-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65\U0001F000-\U0001FAFF]+')
  LOOP
    IF word = '' THEN
      CONTINUE;
    ELSIF word ~ '[\u3005-\u3007\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\U00020000-\U0003FFFF]' THEN
      FOR at IN 1..length(word) LOOP
        stored := stored || substr(word, at, 16);
      END LOOP;
    ELSE
      stored := stored || left(word, 64);
    END IF;
  END LOOP;
  RETURN array_to_tsvector(stored);
END $$;

DROP INDEX messages_search;
ALTER TABLE messages DROP COLUMN tsv;
ALTER TABLE messages ADD COLUMN tsv tsvector GENERATED ALWAYS AS (search_vector(text)) STORED;
CREATE INDEX messages_search ON messages USING gin (chat_id, tsv);

-- Changes up to this position have been removed as too old to sync from.
ALTER TABLE feed_head ADD COLUMN pruned_pos bigint NOT NULL DEFAULT 0;
