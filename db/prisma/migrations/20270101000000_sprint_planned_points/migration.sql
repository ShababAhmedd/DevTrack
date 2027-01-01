-- BUG-AGL-17-01: the planned points of a sprint at the moment it closed, kept as
-- history. Empty until then: an open sprint adds up its issues.
ALTER TABLE sprints ADD COLUMN planned_points INTEGER NULL;

-- Sprints that are already closed: the issues they held at close (the Done ones that
-- stayed and the ones given back at that moment), with the points each had then. The
-- first points change after the close holds them; without one they are unchanged.
UPDATE sprints s
   SET planned_points = (
         SELECT COALESCE(sum(CASE WHEN later.id IS NULL THEN i.story_points
                                  ELSE later.old_value::int END), 0)
           FROM sprint_issues si
           JOIN issues i ON i.id = si.issue_id
           LEFT JOIN LATERAL (
             SELECT a.id, a.old_value
               FROM activities a
              WHERE a.entity_type = 'ISSUE' AND a.entity_id = i.id
                AND a.field = 'story_points' AND a.created_at > s.closed_at
              ORDER BY a.created_at, a.id
              LIMIT 1) later ON TRUE
          WHERE si.sprint_id = s.id
            AND (si.removed_at IS NULL OR si.removed_at = s.closed_at))
 WHERE s.status = 'CLOSED';
