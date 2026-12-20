-- Apply only after the production alias is ready and the old scheduler is off.
-- Store CRON_SECRET as trustify_cron_secret in Supabase Vault first.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'trustify_cron_secret') THEN
    RAISE EXCEPTION 'Missing Trustify Vault secret';
  END IF;
END $$;

-- Run as the scheduling owner. No secret appears in cron.job or in the URL.
CREATE OR REPLACE FUNCTION trustify.dispatch(job text) RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  token text;
BEGIN
  IF job IS NULL OR job NOT IN ('autoVerifyDocument','autoVerifySession','deleteExpiredTokens','updateAllPayments') THEN
    RAISE EXCEPTION 'Unknown job';
  END IF;
  SELECT decrypted_secret INTO STRICT token FROM vault.decrypted_secrets WHERE name = 'trustify_cron_secret';
  RETURN net.http_post(
    url := 'https://trustify-cloud.vercel.app/internal/jobs/' || job,
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Content-Type','application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
END $$;
REVOKE ALL ON FUNCTION trustify.dispatch(text) FROM PUBLIC;
SELECT cron.schedule('trustify-' || job, cadence, format('SELECT trustify.dispatch(%L)',job))
FROM (VALUES ('autoVerifyDocument','0 * * * *'),('autoVerifySession','0 * * * *'),
             ('deleteExpiredTokens','0 0 * * *'),('updateAllPayments','0 0 * * *')) AS jobs(job,cadence);
COMMIT;
