-- +goose Up
CREATE TABLE photos (
    note_id uuid NOT NULL REFERENCES notes ON DELETE CASCADE,
    id uuid NOT NULL,
    position bigint GENERATED ALWAYS AS IDENTITY,
    image bytea NOT NULL,
    PRIMARY KEY (note_id, id)
);

ALTER TABLE photos ALTER COLUMN image SET STORAGE EXTERNAL;

-- +goose Down
DROP TABLE photos;
