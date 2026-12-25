CREATE TABLE "foundation_probe" (
    "id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "foundation_probe_pkey" PRIMARY KEY ("id")
);
