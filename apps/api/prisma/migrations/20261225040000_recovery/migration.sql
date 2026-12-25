BEGIN;
ALTER TABLE "mfa_challenges" ADD COLUMN "replacing" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "mfa_challenges" ADD CONSTRAINT "mfa_replacement_secret" CHECK (NOT "replacing" OR "pending_secret" IS NOT NULL);
CREATE TABLE "recovery_codes" (
 "user_id" UUID NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "code_hash" CHAR(64) NOT NULL CHECK ("code_hash" ~ '^[0-9a-f]{64}$'),
 "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("user_id", "code_hash")
);
COMMIT;
