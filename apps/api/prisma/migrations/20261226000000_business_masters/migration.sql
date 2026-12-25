-- Add business master data without modifying existing authentication or foundation records.

CREATE TABLE "products" (
  "id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "material" VARCHAR(8) NOT NULL,
  "cans_per_bundle" INTEGER NOT NULL,
  "piecework_rate" DECIMAL(14,2) NOT NULL,
  "notes" VARCHAR(1000) NOT NULL DEFAULT '',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "products_code_valid" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  CONSTRAINT "products_name_nonblank" CHECK (btrim("name") <> ''),
  CONSTRAINT "products_revision_valid" CHECK ("revision" > 0),
  CONSTRAINT "products_material_valid" CHECK ("material" IN ('HDPE','PET')),
  CONSTRAINT "products_bundle_valid" CHECK ("cans_per_bundle" BETWEEN 1 AND 1000000),
  CONSTRAINT "products_rate_valid" CHECK ("piecework_rate" >= 0)
);
CREATE UNIQUE INDEX "products_code_key" ON "products"("code");
CREATE INDEX "products_is_active_name_idx" ON "products"("is_active", "name");

CREATE TABLE "customers" (
  "id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "contact_name" VARCHAR(120) NOT NULL DEFAULT '',
  "phone" VARCHAR(40) NOT NULL DEFAULT '',
  "email" VARCHAR(254) NOT NULL DEFAULT '',
  "address" VARCHAR(300) NOT NULL DEFAULT '',
  "city" VARCHAR(100) NOT NULL DEFAULT '',
  "notes" VARCHAR(1000) NOT NULL DEFAULT '',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customers_code_valid" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  CONSTRAINT "customers_name_nonblank" CHECK (btrim("name") <> ''),
  CONSTRAINT "customers_revision_valid" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "customers_code_key" ON "customers"("code");
CREATE INDEX "customers_is_active_name_idx" ON "customers"("is_active", "name");

CREATE TABLE "suppliers" (
  "id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "contact_name" VARCHAR(120) NOT NULL DEFAULT '',
  "phone" VARCHAR(40) NOT NULL DEFAULT '',
  "email" VARCHAR(254) NOT NULL DEFAULT '',
  "address" VARCHAR(300) NOT NULL DEFAULT '',
  "city" VARCHAR(100) NOT NULL DEFAULT '',
  "notes" VARCHAR(1000) NOT NULL DEFAULT '',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suppliers_code_valid" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  CONSTRAINT "suppliers_name_nonblank" CHECK (btrim("name") <> ''),
  CONSTRAINT "suppliers_revision_valid" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "suppliers_code_key" ON "suppliers"("code");
CREATE INDEX "suppliers_is_active_name_idx" ON "suppliers"("is_active", "name");
