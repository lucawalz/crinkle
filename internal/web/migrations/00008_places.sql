-- +goose Up
ALTER TABLE notes
    ADD COLUMN place_name text,
    ADD COLUMN latitude double precision CHECK (latitude BETWEEN -90 AND 90),
    ADD COLUMN longitude double precision CHECK (longitude BETWEEN -180 AND 180),
    ADD CONSTRAINT notes_place_check CHECK (num_nulls(place_name, latitude, longitude) IN (0, 3));

-- +goose Down
ALTER TABLE notes
    DROP COLUMN place_name,
    DROP COLUMN latitude,
    DROP COLUMN longitude;
