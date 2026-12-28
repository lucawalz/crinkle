-- +goose Up
ALTER TABLE shares
    ADD COLUMN language text NOT NULL DEFAULT 'en',
    ADD COLUMN account text NOT NULL DEFAULT '',
    ADD COLUMN ideas jsonb,
    ADD COLUMN readings integer NOT NULL DEFAULT 0,
    ADD COLUMN next_reading_at timestamptz,
    ADD COLUMN settled_at timestamptz,
    DROP CONSTRAINT shares_source_key;

CREATE UNIQUE INDEX shares_waiting_source ON shares (source) WHERE settled_at IS NULL;

ALTER TABLE notes
    ADD COLUMN share_id bigint REFERENCES shares,
    ADD COLUMN unchecked boolean NOT NULL DEFAULT false,
    ADD COLUMN versions jsonb;

-- +goose Down
ALTER TABLE notes
    DROP COLUMN share_id,
    DROP COLUMN unchecked,
    DROP COLUMN versions;
DROP INDEX shares_waiting_source;
ALTER TABLE shares
    DROP COLUMN language,
    DROP COLUMN account,
    DROP COLUMN ideas,
    DROP COLUMN readings,
    DROP COLUMN next_reading_at,
    DROP COLUMN settled_at,
    ADD CONSTRAINT shares_source_key UNIQUE (source);
