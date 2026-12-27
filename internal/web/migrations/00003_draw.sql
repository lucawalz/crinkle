-- +goose Up
ALTER TABLE notes
    ADD COLUMN state text NOT NULL DEFAULT 'jar' CHECK (state IN ('jar', 'open', 'done', 'binned')),
    ADD COLUMN settled_at timestamptz,
    DROP CONSTRAINT notes_jar_wording_key;
CREATE UNIQUE INDEX notes_wording ON notes (jar, wording) WHERE state IN ('jar', 'open');
CREATE UNIQUE INDEX notes_one_open ON notes (jar) WHERE state = 'open';

-- +goose Down
DROP INDEX notes_one_open;
DROP INDEX notes_wording;
DELETE FROM notes WHERE state IN ('done', 'binned');
ALTER TABLE notes
    DROP COLUMN state,
    DROP COLUMN settled_at,
    ADD CONSTRAINT notes_jar_wording_key UNIQUE (jar, wording);
