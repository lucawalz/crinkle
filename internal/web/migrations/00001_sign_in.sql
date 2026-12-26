-- +goose Up
CREATE TABLE people (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email text NOT NULL UNIQUE,
    google_id text NOT NULL UNIQUE,
    name text NOT NULL
);

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    person_id bigint NOT NULL REFERENCES people (id),
    created_at timestamptz NOT NULL,
    last_used_at timestamptz NOT NULL
);

-- +goose Down
DROP TABLE sessions;
DROP TABLE people;
