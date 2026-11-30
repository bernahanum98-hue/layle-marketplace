CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  verified_email TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE auth_identities (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('phone', 'google', 'apple')),
  issuer TEXT NOT NULL CHECK (length(issuer) > 0),
  subject TEXT NOT NULL CHECK (length(subject) > 0),
  verified_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (provider, issuer, subject),
  CHECK (provider <> 'phone' OR (
    issuer = 'layle' AND length(subject) BETWEEN 3 AND 16 AND
    subject GLOB '+[1-9]*' AND substr(subject, 2) NOT GLOB '*[^0-9]*'
  ))
) STRICT;

CREATE INDEX auth_identities_user_idx ON auth_identities (user_id);

CREATE TABLE user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('buyer', 'seller', 'admin')),
  PRIMARY KEY (user_id, role)
) STRICT;

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id);
CREATE INDEX auth_sessions_expiry_idx ON auth_sessions (expires_at);

CREATE TABLE email_challenges (
  token_hash TEXT PRIMARY KEY NOT NULL,
  browser_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX email_challenges_expiry_idx ON email_challenges (expires_at);

CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX auth_rate_limits_expiry_idx ON auth_rate_limits (expires_at);
