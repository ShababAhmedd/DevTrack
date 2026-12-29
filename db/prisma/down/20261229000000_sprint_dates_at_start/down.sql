ALTER TABLE sprints
  DROP CONSTRAINT sprints_started_has_dates,
  DROP CONSTRAINT sprints_end_after_start;

-- The old rules need a start date and an end date 13 days later on every sprint,
-- so the dates of sprints that do not fit are rewritten.
UPDATE sprints
   SET start_date = COALESCE(start_date, CURRENT_DATE),
       end_date = COALESCE(start_date, CURRENT_DATE) + 13
 WHERE start_date IS NULL OR end_date IS DISTINCT FROM start_date + 13;

ALTER TABLE sprints
  ALTER COLUMN start_date SET NOT NULL,
  ALTER COLUMN end_date SET NOT NULL,
  ADD CONSTRAINT sprints_check CHECK (end_date = start_date + 13);
