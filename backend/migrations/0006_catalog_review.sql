ALTER TABLE products ADD COLUMN moderation_state TEXT NOT NULL DEFAULT 'draft'
  CHECK (moderation_state IN ('draft', 'pending', 'approved', 'rejected'));

ALTER TABLE products ADD COLUMN moderation_version INTEGER NOT NULL DEFAULT 0
  CHECK (moderation_version >= 0);

ALTER TABLE products ADD COLUMN photo_key TEXT;

UPDATE products SET moderation_state = 'approved' WHERE status = 'active';

CREATE INDEX products_review_idx ON products (moderation_state, id);
CREATE UNIQUE INDEX products_photo_idx ON products (photo_key) WHERE photo_key IS NOT NULL;

CREATE TABLE product_reviews (
  product_id TEXT NOT NULL REFERENCES products(id),
  moderation_version INTEGER NOT NULL,
  admin_id TEXT NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reason TEXT NOT NULL,
  decided_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (product_id, moderation_version)
) STRICT;

CREATE TABLE product_photo_uploads (
  object_key TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX product_photo_uploads_age_idx ON product_photo_uploads (created_at, object_key);
