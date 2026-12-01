ALTER TABLE markets ADD COLUMN reservation_minutes INTEGER
  CHECK (reservation_minutes BETWEEN 1 AND 10080);

ALTER TABLE orders ADD COLUMN pending_expires_at INTEGER;

ALTER TABLE orders ADD COLUMN cancellation_reason TEXT
  CHECK (cancellation_reason IN ('buyer', 'expired'));

CREATE INDEX orders_pending_expiry_idx ON orders (pending_expires_at, id)
  WHERE status = 'pending' AND pending_expires_at IS NOT NULL;
