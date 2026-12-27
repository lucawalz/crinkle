-- +goose Up
ALTER TABLE titles
    DROP CONSTRAINT titles_kind_check,
    ADD CONSTRAINT titles_kind_check CHECK (kind IN ('movie', 'tv', 'book'));

-- +goose Down
UPDATE notes SET state = 'binned', settled_at = now() WHERE id IN (
    SELECT id FROM (
        SELECT id, row_number() OVER (PARTITION BY wording ORDER BY state = 'open' DESC, created_at, id) AS place
        FROM notes WHERE jar = 'books' AND state IN ('jar', 'open')
    ) AS held WHERE place > 1
);
UPDATE notes SET title_kind = NULL, title_id = NULL WHERE title_kind = 'book';
DELETE FROM titles WHERE kind = 'book';
ALTER TABLE titles
    DROP CONSTRAINT titles_kind_check,
    ADD CONSTRAINT titles_kind_check CHECK (kind IN ('movie', 'tv'));
