# Trustify on Vercel and Supabase

The hosted deployment keeps the Express API at `/v1`. The frontend can keep using Render until the migration checks pass. The browser demo still works independently.

```mermaid
flowchart LR
  UI[Trustify] --> V[Vercel]
  V -->|JSON| API[Express in Singapore]
  V -->|multipart rewrite| E[Supabase Edge]
  E -->|authorize then submit manifest| API
  E -->|temporary private files| S[Supabase Storage]
  API --> S
  API --> P[(Private Postgres schema)]
  C[Supabase Cron] -->|authenticated POST| API
```

## Database

Use a dedicated application login for each schema. Keep both schemas out of the Supabase Data API. Run [schema.sql](schema.sql) as the migration owner. For staging, replace the schema identifier `trustify` with `trustify_stage`. Provision a separate login with a generated password using a secret manager. Grant only schema usage and table DML.

```sql
GRANT USAGE ON SCHEMA trustify TO trustify_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON trustify.records TO trustify_api;
```

Use the transaction pooler URI on port 6543 for `TRUSTIFY_DATABASE_URL`. Set `TRUSTIFY_SCHEMA` explicitly. The adapter verifies TLS using the [Supabase CA](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt). No SSL query parameters are needed. Omitting the Postgres URL keeps the standalone server on MongoDB and the original scheduler.

Mongoose 5 still validates inputs, runs hooks and populates references. A collection adapter stores BSON dates and identifiers with explicit types in JSONB. PostgreSQL handles indexed equalities, unique constraints and row locks. Mingo runs the remaining predicates and pipelines in memory. This suits the small demo dataset. Test each new model operation against both stores. Larger collections need SQL pagination and aggregation before scaling up.

- Seed only a disposable preview with `node scripts/seed.js`. Give it its own JWT secret, private and public buckets and mock payments.
- For a migration, supply a read-only Atlas URI in `MONGODB_URL`. Set the target Postgres URL, schema, `NODE_ENV` and `JWT_SECRET` in the process environment.
- Run `node cloud/import.cjs --import` once against an empty target. It reads a MongoDB snapshot, rejects unknown collections, inserts in one transaction and compares every value before committing.
- Run `node cloud/import.cjs --check` to compare again without writes. If anything differs, keep the source live, preserve the previous copy, and import into a fresh target during the write freeze.
- Existing Storage references continue to use their original buckets. Legacy HTTP URLs remain unchanged. Audit the underlying objects separately. Never substitute a different document with a similar filename.

## Deployment

1. Create a private document bucket and a separate public bucket for fingerprint metadata. Configure the API with `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET`, `SUPABASE_PUBLIC_BUCKET` and separate random `UPLOAD_SECRET` and `CRON_SECRET`. Keep service credentials server-side. Preserve the source JWT and file signing secrets only on production.
2. Set `CLIENT_URL`, `SERVER_URL`, Google credentials and `GOOGLE_CALLBACK_URL`. Register the exact HTTPS callback ending in `/v1/auth/google/callback` with Google. Keep the former URI for rollback. Configure Gemini separately. Use mock payments and a fresh, funded devnet signer for this showcase. Keep all private keys out of Git.
3. Set `SUPABASE_URL` and `TRUSTIFY_SCHEMA` locally. Run `node cloud/stage.cjs /absolute/new/directory`. Link that directory to the API project and deploy it with the Vercel CLI. Always deploy the generated directory. Its rewrite rules depend on the target environment. Use a protected preview first, then `vercel deploy --prod --skip-domain` for the unpromoted production candidate.
4. Deploy [the upload function](../supabase/functions/trustify-uploads/index.ts) as `trustify-uploads` on Supabase. For previews copy the same source to a deployment directory named `trustify-stage-uploads`. Use `supabase functions deploy <name> --no-verify-jwt` because Express validates Trustify tokens. Set Edge secrets `TF_ORIGIN` to the fixed API origin, `TF_BUCKET` to the private bucket and `TF_SECRET` to the matching upload secret. Previews use `TF_STAGE_` instead of `TF_` and require `TF_STAGE_BYPASS` for Vercel preview protection. Update the preview origin on each new preview.
5. The relay authenticates document uploads before writing random temporary objects. Express applies role checks and validates files again. Verification hashes the supplied file in memory. The relay removes temporary files in a finally block. Monitor the private `relay/` prefix for abandoned objects after interruptions. The hosted limit is 5 MiB per file and 30 MiB of files per request.
6. Test health, role permissions, token refresh, document and session workflows, uploads above 4.5 MB, signed downloads, wallet verification and Google login. Use `API_URL=<preview>/v1 node scripts/smoke-e2e.js` only on disposable QA data with mock payments and a funded devnet signer. The script creates records and mints on devnet.

## Switch and rollback

- Stop the old writer and scheduler during a short maintenance window. Recheck all records. Promote the candidate only after a clean check. Keep the frontend on its prior build until the new API and relay respond correctly.
- Store the API cron secret in Supabase Vault as `trustify_cron_secret`. Verify the API hostname in [schedule.sql](schedule.sql) and apply it as the scheduler owner. Inspect cron history and pg_net responses for failures. Jobs use UTC.
- Set the frontend production `REACT_APP_API_BASE_URL` to the promoted origin plus `/v1`, rebuild, and verify the public site and offline demo. Update the Render health workflow after cutover.
- To roll back, pause the new writer and the four Trustify cron jobs first. If any writes occurred, reconcile the changed records into the old store before resuming Render and restoring the previous frontend build. The snapshot import does not provide continuous replication.
- Free projects can still [pause after low activity](https://supabase.com/docs/guides/platform/free-project-pausing). Monitor usage and provider notifications. The offline demo is the fallback during outages.
