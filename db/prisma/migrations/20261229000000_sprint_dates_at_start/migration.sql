-- AGL-17.1: a sprint is planned without dates; they are set when it starts, and
-- the end date can be any day after the start date (it was always start + 13).
ALTER TABLE sprints
  ALTER COLUMN start_date DROP NOT NULL,
  ALTER COLUMN end_date DROP NOT NULL,
  DROP CONSTRAINT sprints_check,
  ADD CONSTRAINT sprints_end_after_start CHECK (end_date > start_date),
  ADD CONSTRAINT sprints_started_has_dates
    CHECK (status = 'PLANNED' OR (start_date IS NOT NULL AND end_date IS NOT NULL));

-- removed_at now also marks the unfinished issues a closed sprint gave back to the
-- backlog. The demo data was made without it: take it from the issue history.
UPDATE sprint_issues si
   SET removed_at = s.closed_at
  FROM sprints s
 WHERE s.id = si.sprint_id AND s.status = 'CLOSED' AND si.removed_at IS NULL
   AND EXISTS (SELECT 1 FROM activities a
                WHERE a.entity_type = 'ISSUE' AND a.entity_id = si.issue_id
                  AND a.field = 'sprint' AND a.old_value = s.name
                  AND a.new_value IS NULL AND a.created_at = s.closed_at);
