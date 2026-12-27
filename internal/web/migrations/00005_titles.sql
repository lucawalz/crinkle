-- +goose Up
CREATE TABLE titles (
    kind text NOT NULL CHECK (kind IN ('movie', 'tv')),
    id bigint NOT NULL,
    about jsonb,
    refreshed_at timestamptz NOT NULL,
    PRIMARY KEY (kind, id)
);
ALTER TABLE notes
    ADD COLUMN title_kind text,
    ADD COLUMN title_id bigint,
    ADD CHECK ((title_kind IS NULL) = (title_id IS NULL)),
    ADD FOREIGN KEY (title_kind, title_id) REFERENCES titles (kind, id);
DROP INDEX notes_wording;
CREATE UNIQUE INDEX notes_wording ON notes (jar, wording) WHERE state IN ('jar', 'open') AND title_id IS NULL;
CREATE UNIQUE INDEX notes_title ON notes (jar, title_kind, title_id) WHERE state IN ('jar', 'open');

-- +goose Down
DROP INDEX notes_title;
DROP INDEX notes_wording;
ALTER TABLE notes
    DROP COLUMN title_kind,
    DROP COLUMN title_id;
CREATE UNIQUE INDEX notes_wording ON notes (jar, wording) WHERE state IN ('jar', 'open');
DROP TABLE titles;
