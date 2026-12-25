BEGIN;
-- Deliberately revoke password-only sessions. Preserve users and password hashes.
DELETE FROM "auth_sessions";
ALTER TABLE "auth_sessions" ADD COLUMN "mfa_verified_at" TIMESTAMPTZ(3) NOT NULL;
ALTER TABLE "app_users" ADD COLUMN "mfa_secret" TEXT, ADD COLUMN "mfa_last_step" BIGINT;
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_mfa_consistency" CHECK (("mfa_secret" IS NULL AND "mfa_last_step" IS NULL) OR ("mfa_secret" IS NOT NULL AND "mfa_last_step" IS NOT NULL AND "mfa_last_step" >= 0));
CREATE TABLE "mfa_challenges" (
 "user_id" UUID PRIMARY KEY REFERENCES "app_users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "token_hash" CHAR(64) NOT NULL UNIQUE CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
 "password_stamp" CHAR(64) NOT NULL CHECK ("password_stamp" ~ '^[0-9a-f]{64}$'),
 "pending_secret" TEXT,
 "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 5),
 "expires_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "mfa_challenges_expires_at_idx" ON "mfa_challenges"("expires_at");
COMMIT;
