CREATE TABLE IF NOT EXISTS identity_rooms (
 code TEXT PRIMARY KEY, rev INTEGER NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS identity_expiry ON identity_rooms(expires);
