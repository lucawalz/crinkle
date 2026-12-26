-- +goose Up
CREATE TABLE notes (
    id uuid PRIMARY KEY,
    jar text NOT NULL,
    title text NOT NULL,
    wording text NOT NULL,
    text text NOT NULL,
    link text NOT NULL,
    author_id bigint NOT NULL REFERENCES people (id),
    created_at timestamptz NOT NULL,
    UNIQUE (jar, wording)
);

-- +goose Down
DROP TABLE notes;
