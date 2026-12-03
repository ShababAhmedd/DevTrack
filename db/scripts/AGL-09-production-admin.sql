-- AGL-09: the first admin account for production (no demo data there).
-- Run once with Actions > DB script > target production, after the release.
-- The hash is Argon2id of a long random temporary password, kept out of the repo.
-- must_reset_pw = TRUE: the admin sets a new password at first login.
-- If the email already exists (for example on staging), nothing is changed.
INSERT INTO users (full_name, email, password_hash, role, is_active, must_reset_pw)
VALUES (
  'Admin User',
  'admin@devtrack.local',
  '$argon2id$v=19$m=19456,t=2,p=1$qH7yTEeLNCy1gDYwjWxXKQ$qH9yQuAeY62O0s8GjU++zjL5sZr3SIYjLxZ3VWsREnY',
  'ADMIN',
  TRUE,
  TRUE
)
ON CONFLICT DO NOTHING;

SELECT id, email, role, is_active, must_reset_pw
  FROM users
 WHERE email = 'admin@devtrack.local';
