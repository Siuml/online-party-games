CREATE TABLE IF NOT EXISTS identity_library (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  words TEXT NOT NULL,
  size INTEGER NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE(owner, request_id)
);
CREATE INDEX IF NOT EXISTS identity_library_public ON identity_library(deleted,published,updated DESC,id);
CREATE INDEX IF NOT EXISTS identity_library_mine ON identity_library(owner,deleted,updated DESC,id);
