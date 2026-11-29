CREATE TABLE variants (
  sku TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price > 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0)
);
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','preparing','shipped','delivered','cancelled')),
  shipping INTEGER CHECK(shipping >= 0),
  paid INTEGER NOT NULL DEFAULT 0 CHECK(paid IN (0,1)),
  tracking TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE order_lines (
  order_id TEXT NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL REFERENCES variants(sku),
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price > 0),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
  PRIMARY KEY(order_id, sku)
);

CREATE TRIGGER reserve_order_stock
BEFORE UPDATE OF status ON orders
WHEN OLD.status = 'pending' AND NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'insufficient_stock')
    WHERE EXISTS (
      SELECT 1 FROM order_lines JOIN variants USING (sku)
      WHERE order_id = OLD.id AND variants.stock < order_lines.quantity
    );
  UPDATE variants SET stock = stock - (
    SELECT quantity FROM order_lines WHERE order_id = OLD.id AND sku = variants.sku
  ) WHERE sku IN (SELECT sku FROM order_lines WHERE order_id = OLD.id);
END;

CREATE TRIGGER release_order_stock
AFTER UPDATE OF status ON orders
WHEN OLD.status IN ('confirmed', 'preparing') AND NEW.status = 'cancelled'
BEGIN
  UPDATE variants SET stock = stock + (
    SELECT quantity FROM order_lines WHERE order_id = OLD.id AND sku = variants.sku
  ) WHERE sku IN (SELECT sku FROM order_lines WHERE order_id = OLD.id);
END;

INSERT INTO variants (sku, name, size, price) VALUES
  ('00351A1734', 'Marcus Mavi Pro', '32/32', 4970),
  ('0017783046', '177 Comfort', '32/32', 4970),
  ('0010289-A4009', 'Toronto Street', '32/32', 4970);
