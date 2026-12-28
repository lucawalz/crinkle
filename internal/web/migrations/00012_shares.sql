-- +goose Up
CREATE TABLE share_keys (
    person_id bigint PRIMARY KEY REFERENCES people (id),
    token_hash bytea NOT NULL UNIQUE,
    created_at timestamptz NOT NULL
);

CREATE TABLE shares (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id bigint NOT NULL REFERENCES people (id),
    created_at timestamptz NOT NULL,
    text text NOT NULL,
    link text NOT NULL,
    source text UNIQUE
);

CREATE TABLE screenshots (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    share_id bigint NOT NULL REFERENCES shares ON DELETE CASCADE,
    image bytea NOT NULL
);

ALTER TABLE screenshots ALTER COLUMN image SET STORAGE EXTERNAL;

-- +goose Down
DROP TABLE screenshots;
DROP TABLE shares;
DROP TABLE share_keys;
