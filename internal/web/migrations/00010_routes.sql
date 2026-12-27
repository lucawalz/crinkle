-- +goose Up
ALTER TABLE notes ADD COLUMN route jsonb;

-- +goose Down
ALTER TABLE notes DROP COLUMN route;
