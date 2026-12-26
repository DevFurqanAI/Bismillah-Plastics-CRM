-- Native (Flutter) clients authenticate with a bearer token instead of a
-- browser cookie. Sessions now record which transport issued them so a
-- native session can be given a longer, renewable lifetime without
-- affecting web session behavior (default WEB preserves existing rows).
BEGIN;

CREATE TYPE session_client AS ENUM ('WEB', 'NATIVE');
ALTER TABLE auth_sessions ADD COLUMN client_type session_client NOT NULL DEFAULT 'WEB';

COMMIT;
