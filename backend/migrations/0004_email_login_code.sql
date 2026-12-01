ALTER TABLE email_challenges ADD COLUMN code_hash TEXT;

ALTER TABLE email_challenges ADD COLUMN code_attempts_left INTEGER NOT NULL DEFAULT 5
  CHECK (code_attempts_left BETWEEN 0 AND 5);

CREATE UNIQUE INDEX email_challenges_one_code_idx ON email_challenges (email)
  WHERE code_hash IS NOT NULL;
