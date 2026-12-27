-- +goose Up
ALTER TABLE notes ADD COLUMN comment text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE notes DROP COLUMN comment;
