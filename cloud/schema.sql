-- Run as the migration owner, never as the application login.
BEGIN;
CREATE SCHEMA IF NOT EXISTS trustify;
REVOKE ALL ON SCHEMA trustify FROM PUBLIC;
CREATE TABLE IF NOT EXISTS trustify.records (
  collection text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{24}$'),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND (body #>> '{_id,$oid}') IS NOT DISTINCT FROM id),
  PRIMARY KEY (collection, id)
);
REVOKE ALL ON trustify.records FROM PUBLIC;
CREATE UNIQUE INDEX IF NOT EXISTS unique_email ON trustify.records ((body->>'email')) WHERE collection='users';
CREATE UNIQUE INDEX IF NOT EXISTS unique_name ON trustify.records (collection,(body->>'name'))
  WHERE collection IN ('roles','notarizationFields','notarizationServices');
CREATE UNIQUE INDEX IF NOT EXISTS unique_order ON trustify.records ((body->>'orderCode')) WHERE collection='payments';
CREATE INDEX IF NOT EXISTS record_lookup ON trustify.records USING gin (body jsonb_path_ops);
COMMIT;
