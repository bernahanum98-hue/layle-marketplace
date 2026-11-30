CREATE TABLE countries (
  code TEXT PRIMARY KEY NOT NULL CHECK (code GLOB '[A-Z][A-Z]'),
  name TEXT NOT NULL,
  calling_code TEXT NOT NULL CHECK (
    length(calling_code) BETWEEN 2 AND 4 AND
    calling_code GLOB '+[1-9]*' AND substr(calling_code, 2) NOT GLOB '*[^0-9]*'
  )
) STRICT;

CREATE TABLE currencies (
  code TEXT PRIMARY KEY NOT NULL CHECK (code GLOB '[A-Z][A-Z][A-Z]'),
  minor_digits INTEGER NOT NULL CHECK (minor_digits BETWEEN 0 AND 4)
) STRICT;

CREATE TABLE markets (
  country_code TEXT PRIMARY KEY NOT NULL REFERENCES countries(code),
  currency_code TEXT NOT NULL REFERENCES currencies(code),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1))
) STRICT;

CREATE TABLE market_locales (
  country_code TEXT NOT NULL REFERENCES markets(country_code) ON DELETE CASCADE,
  locale TEXT NOT NULL,
  PRIMARY KEY (country_code, locale)
) STRICT;

CREATE TABLE sellers (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended'))
) STRICT;

CREATE INDEX sellers_owner_idx ON sellers (owner_id);

CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  seller_id TEXT NOT NULL REFERENCES sellers(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  UNIQUE (id, seller_id)
) STRICT;

CREATE INDEX products_seller_idx ON products (seller_id);

CREATE TABLE product_variants (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  size TEXT NOT NULL,
  color TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  FOREIGN KEY (product_id, seller_id) REFERENCES products(id, seller_id),
  UNIQUE (id, seller_id),
  UNIQUE (seller_id, sku),
  UNIQUE (product_id, size, color)
) STRICT;

CREATE TABLE variant_prices (
  variant_id TEXT NOT NULL REFERENCES product_variants(id),
  currency_code TEXT NOT NULL REFERENCES currencies(code),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (variant_id, currency_code)
) STRICT;

CREATE TABLE product_media (
  product_id TEXT NOT NULL REFERENCES products(id),
  object_key TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (product_id, position)
) STRICT;

CREATE TABLE orders (
  id TEXT PRIMARY KEY NOT NULL,
  buyer_id TEXT NOT NULL REFERENCES users(id),
  seller_id TEXT NOT NULL REFERENCES sellers(id),
  country_code TEXT NOT NULL REFERENCES markets(country_code),
  currency_code TEXT NOT NULL REFERENCES currencies(code),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')
  ),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (buyer_id, idempotency_key),
  UNIQUE (id, seller_id)
) STRICT;

CREATE INDEX orders_seller_idx ON orders (seller_id, created_at);

CREATE TABLE order_lines (
  order_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  sku_snapshot TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  size_snapshot TEXT NOT NULL,
  color_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor > 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  FOREIGN KEY (order_id, seller_id) REFERENCES orders(id, seller_id),
  FOREIGN KEY (variant_id, seller_id) REFERENCES product_variants(id, seller_id),
  PRIMARY KEY (order_id, variant_id)
) STRICT;
