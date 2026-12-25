-- Add login identities only. Preserve the foundation probe and existing migration.
CREATE TYPE "app_user_role" AS ENUM ('SUPER_ADMIN', 'OWNER');

CREATE TABLE "app_users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(100) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "app_user_role" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_users_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "app_users_email_normalized" CHECK ("email" <> '' AND "email" = lower(btrim("email"))),
    CONSTRAINT "app_users_name_nonblank" CHECK (btrim("display_name") <> ''),
    CONSTRAINT "app_users_password_argon2id" CHECK ("password_hash" LIKE '$argon2id$%')
);
CREATE UNIQUE INDEX "app_users_email_key" ON "app_users"("email");
