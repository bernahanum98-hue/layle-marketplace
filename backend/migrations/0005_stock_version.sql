ALTER TABLE product_variants ADD COLUMN stock_version INTEGER NOT NULL DEFAULT 0
  CHECK (stock_version >= 0);
