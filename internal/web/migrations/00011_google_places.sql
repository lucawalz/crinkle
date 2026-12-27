-- +goose Up
ALTER TABLE notes
    ADD COLUMN google_place_id text,
    ADD COLUMN located_at timestamptz,
    DROP CONSTRAINT notes_place_check,
    ADD CONSTRAINT notes_place_check CHECK (
        num_nulls(latitude, longitude) IN (0, 2)
        AND num_nulls(google_place_id, located_at) IN (0, 2)
        AND (place_name IS NULL) = (latitude IS NULL AND google_place_id IS NULL)
    );

-- +goose Down
UPDATE notes SET place_name = NULL WHERE latitude IS NULL;
ALTER TABLE notes
    DROP CONSTRAINT notes_place_check,
    DROP COLUMN google_place_id,
    DROP COLUMN located_at,
    ADD CONSTRAINT notes_place_check CHECK (num_nulls(place_name, latitude, longitude) IN (0, 3));
