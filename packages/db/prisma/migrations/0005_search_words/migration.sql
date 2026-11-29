-- Words of a message, split exactly as `searchQuery` (packages/shared/src/messages/text.ts)
-- splits a request, with the same list of spaces, punctuation and symbols. The default text parser kept addresses, URLs,
-- numbers and paths as single words and broke scripts with combining marks apart.
CREATE FUNCTION search_vector(content text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT array_to_tsvector(coalesce(array_agg(DISTINCT left(word, 64)), '{}'))
  FROM regexp_split_to_table(
    replace(lower(normalize(coalesce(content, ''), NFC) COLLATE "und-x-icu"), 'ς', 'σ'),
    '[\u0001-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00A9\u00AB-\u00B1\u00B4\u00B6-\u00B8\u00BB\u00BF\u00D7\u00F7\u037E\u0387\u055A-\u055F\u0589\u05BE\u060C\u061B\u061F\u0964\u0965\u0E4F\u1680\u2000-\u2BFF\u2E00-\u2E7F\u3000-\u3004\u3008-\u3020\u302A-\u3030\u3036\u3037\u303D-\u303F\uFE00-\uFE6F\uFEFF\uFF00-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65\U0001F000-\U0001FAFF]+'
  ) AS word
  WHERE word <> ''
$$;

DROP INDEX messages_search;
ALTER TABLE messages DROP COLUMN tsv;
ALTER TABLE messages ADD COLUMN tsv tsvector GENERATED ALWAYS AS (search_vector(text)) STORED;
CREATE INDEX messages_search ON messages USING gin (chat_id, tsv);
