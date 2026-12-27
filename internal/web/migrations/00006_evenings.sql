-- +goose Up
ALTER TABLE notes
    ADD COLUMN put_back_at timestamptz,
    ADD COLUMN unfolded_by bigint[];
CREATE TABLE redraws (
    person_id bigint NOT NULL REFERENCES people (id),
    jar text NOT NULL,
    evening timestamptz NOT NULL,
    PRIMARY KEY (person_id, jar, evening)
);

-- +goose Down
DROP TABLE redraws;
ALTER TABLE notes
    DROP COLUMN put_back_at,
    DROP COLUMN unfolded_by;
