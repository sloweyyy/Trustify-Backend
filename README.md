<div align="center">

<img src="https://raw.githubusercontent.com/sloweyyy/Trustify-Frontend/main/docs/brand/logos/b-header-color.svg" alt="Trustify" height="56" />

### Trustify API

REST API for **Trustify**, an online notarization (công chứng trực tuyến) platform. It handles document intake, notary review and digital signatures, payment, and minting each notarized document as an NFT on Solana.

[![CI](https://github.com/sloweyyy/Trustify-Backend/actions/workflows/ci.yml/badge.svg)](https://github.com/sloweyyy/Trustify-Backend/actions/workflows/ci.yml)
[![API health](https://img.shields.io/website?url=https%3A%2F%2Ftrustify-cloud.vercel.app%2Fhealth&label=api)](https://trustify-cloud.vercel.app/health)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/sloweyyy/Trustify-Backend)

**[Live app](https://trustify.slowey.dev)** · **[API health](https://trustify-cloud.vercel.app/health)** · **[Frontend](https://github.com/sloweyyy/Trustify-Frontend)** · **[Pitch deck](https://www.canva.com/design/DAGnFWahmVs/YdtYLPQEpEvYkGgjJCtqpg/view)**

</div>

## Contents

- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [API overview](#api-overview)
- [Project structure](#project-structure)
- [Testing and CI](#testing-and-ci)
- [Deployment](#deployment)
- [QA environment](#qa-environment)

## How it works

A user submits a **hồ sơ** (notarization request) with the required documents. A notary reviews it, uploads the notarized output, and both sides sign. After payment, the output is stored and minted as an NFT that appears in the user's document wallet. Multi-party **sessions** follow the same path with several signers.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> pending: User uploads hồ sơ
    pending --> processing: Notary accepts
    processing --> digitalSignature: Notary uploads output
    digitalSignature --> completed: User and notary sign
    pending --> rejected
    processing --> rejected
    completed --> [*]: Payment, then NFT minted to the wallet
```

| Status | Label in the app |
|---|---|
| `pending` | Chờ xử lý |
| `processing` | Đang xử lý |
| `digitalSignature` | Chờ ký số |
| `completed` | Hoàn tất |
| `rejected` | Bị từ chối |

## Document privacy and verification

- **Documents stay private.** Uploads, notarized outputs and signatures go to a private bucket and are stored as `storage://<key>` references. API responses replace each reference with a short-lived signed link (`/v1/files/<key>?exp=…&sig=…`, 1 hour by default), so only someone who can read the record gets a working link.
- **Only a fingerprint is public.** Each minted NFT's metadata holds the file's SHA-256 hash, issuer and date, never the file, its name or a link to it.
- **Anyone can verify a copy.** `POST /v1/nft/verify-file` (multipart `file` + `mintAddress`) hashes the file in memory and compares it with the on-chain record: `match: true | false`, or `null` for records minted before fingerprints existed.
- Existing data was moved with `node scripts/migrate-private-storage.js --apply` (dry-run without `--apply`).

## Architecture

```mermaid
flowchart LR
    Web["Web app<br/>React · Vercel"] -->|REST /v1| API["Trustify API<br/>Express · Vercel"]
    API --> DB[("Supabase Postgres")]
    Web -->|Multipart via Vercel| Edge["Supabase Edge"]
    Edge -->|File manifest| API
    Jobs["Supabase Cron"] --> API
    API --> Files[("File storage<br/>Supabase Storage")]
    API --> Chain["Solana devnet<br/>Metaplex NFTs"]
    API --> Pay["PayOS"]
    API --> AI["Gemini<br/>chat assistant"]
    API --> Auth["Google OAuth"]
    API --> Mail["SMTP"]
```

For local development, use MongoDB and a JWT secret. The API supports the following fallbacks.

| Missing | Fallback |
|---|---|
| PayOS keys, or `PAYMENT_MODE=mock` | Checkout is simulated as paid, so the full flow still runs |
| Supabase / Firebase | Private files go to `./storage-private`; public NFT metadata to `./uploads` |
| Pinata | NFT metadata is stored in public file storage |
| SMTP | Delivery is disabled and the server logs a diagnostic |
| Google OAuth / Gemini | `/v1/auth/google` and `/v1/chatbot` return `503` |
| `WALLET_PRIVATE_KEY` | A throwaway keypair is generated; minting fails without devnet SOL |

## Quick start

**Requirements:** Node.js 20, and Docker (or any MongoDB).

```bash
git clone https://github.com/sloweyyy/Trustify-Backend.git
cd Trustify-Backend
yarn install

docker run -d --name trustify-mongo -p 27017:27017 mongo:6
cp .env.example .env          # minimal: NODE_ENV, PORT, MONGODB_URL, JWT_SECRET

yarn seed                     # notarization catalog + QA accounts
yarn dev                      # http://localhost:3000 (Swagger at /v1/docs in development)
```

Check the whole flow end to end: upload → review → sign → pay → mint NFT.

```bash
PAYMENT_MODE=mock yarn dev
API_URL=http://localhost:3000/v1 node scripts/smoke-e2e.js
```

> Running the web app locally too? It also defaults to port 3000, so start the API with `PORT=3100` and point the frontend at `http://localhost:3100/v1`.

| Command | What it does |
|---|---|
| `yarn dev` | Start with nodemon (development mode; Swagger enabled) |
| `yarn start:prod` | Start the standalone Node server |
| `yarn test` | Jest unit and integration tests (needs MongoDB) |
| `yarn lint` | ESLint |
| `yarn seed` | Upsert 10 fields, 45 services and 4 QA accounts (safe to re-run) |
| `node scripts/smoke-e2e.js` | End-to-end API check, including a devnet NFT mint |
| `node scripts/get-balance.js` | Devnet wallet balance |

## Configuration

Start with `.env.example` for local development. See the [hosted configuration](cloud/README.md) for Vercel and Supabase.

| Variable | Required | Notes |
|---|---|---|
| `JWT_SECRET` | Yes | Sign login tokens |
| `MONGODB_URL` | MongoDB | Used by the standalone server when no Postgres URL is set |
| `TRUSTIFY_DATABASE_URL`, `TRUSTIFY_SCHEMA` | Postgres | Supabase transaction pooler and private schema |
| `UPLOAD_SECRET`, `CRON_SECRET` | Vercel | Separate credentials for the upload relay and scheduled jobs |
| `CLIENT_URL`, `SERVER_URL` | Production | Used for redirects, email links and local file URLs |
| `STORAGE_DRIVER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Optional | `supabase`, `firebase` or `local`; auto-detected from keys |
| `SUPABASE_BUCKET`, `SUPABASE_PUBLIC_BUCKET` | Optional | Private document bucket (default `trustify-documents`) and public metadata bucket (default `trustify`) |
| `FILE_URL_TTL_SECONDS`, `FILE_URL_SECRET` | Optional | Signed file link lifetime (default 3600) and signing secret (default `JWT_SECRET`) |
| `SOLANA_CLUSTER_URL`, `WALLET_PRIVATE_KEY` | Optional | Base64 secret key of a wallet with devnet SOL |
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`, `PAYMENT_MODE` | Optional | Real PayOS checkout, or `mock` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional | Chat assistant (default model `gemini-3.5-flash`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Optional | "Sign in with Google" |
| `SMTP_*`, `EMAIL_FROM` | Optional | Transactional email |
| `PINATA_API_KEY`, `PINATA_SECRET_KEY` | Optional | Store NFT metadata on IPFS |

## API overview

All routes are under `/v1`. Swagger UI is served at `/v1/docs` in development only. Health check: `GET /health`.

| Prefix | Purpose |
|---|---|
| `/auth` | Register, login, refresh, password reset, email verification, Google OAuth |
| `/users` | User accounts and profile |
| `/notarization-fields`, `/notarization-services` | Notarization catalog (fields, services, required documents, prices) |
| `/notarization` | Hồ sơ upload, status, notary review, digital signatures |
| `/session` | Multi-party notarization sessions |
| `/payments` | PayOS checkout, callback, a user's own payments |
| `/userWallet`, `/nft` | Document wallet, NFT transfer and purchase, on-chain metadata |
| `/notary`, `/admin/metrics` | Notary and admin dashboards |
| `/chatbot` | Gemini-powered assistant (Vietnamese notarization FAQ) |
| `/role`, `/email` | Roles and email helpers |

Roles: `user`, `notary`, `admin` (see `src/config/roles.js`).

## Project structure

```
src/
├── index.js / app.js     # Server bootstrap, middleware, /health, /uploads
├── config/               # env, passport, roles, storage drivers, PayOS, Solana, Firebase
├── routes/v1/            # Express routers with Swagger annotations
├── controllers/          # HTTP layer
├── services/             # Business logic (notarization, session, payment, wallet, cron…)
├── models/               # Mongoose schemas
├── middlewares/          # auth, validation, rate limiting, error handling
├── validations/          # Joi schemas
└── seed/catalog.json     # 10 fields / 45 services from the business requirements
scripts/                  # seed, end-to-end smoke test, devnet wallet tools
tests/                    # Jest unit + integration tests
```

## Testing and CI

```bash
yarn test
```

GitHub Actions (`.github/workflows/ci.yml`) runs the full suite with disposable MongoDB and PostgreSQL services on main and pull requests. GitGuardian scans every PR for secrets.

## Deployment

Follow the [deployment guide](cloud/README.md) for packaging, configuration, data migration and rollback.

| Piece | Hosted QA environment |
|---|---|
| API | Vercel project `trustify-cloud`, Node 24 in Singapore, Express at `/v1` |
| Database | Supabase Postgres with a private schema and transaction pooling |
| Files | Supabase Storage with private documents and public fingerprint metadata |
| Uploads | Supabase Edge relay for multipart requests, up to 5 MiB per file and 30 MiB per batch |
| Jobs | Supabase Cron checks documents and sessions hourly. It checks payments and expired tokens daily. |
| Web app | Vercel project `trustify-notary` |
| Payments and certificates | Simulated payments and Solana devnet NFTs |

The API uses a packaged deployment. Merging this repository alone does not deploy a new API version.
Render is suspended. The Atlas snapshot is a rollback reference and receives no new writes.
Use the seed script only on disposable QA databases.

A `Dockerfile` (Node 20 Alpine) is included for container hosts.

## QA environment

| | |
|---|---|
| Web app | https://trustify.slowey.dev |
| API | https://trustify-cloud.vercel.app |

| Role | Email | Password |
|---|---|---|
| Admin | `trustify.admin@example.com` | `Trustify@123` |
| Notary | `trustify.notary@example.com` | `Trustify@123` |
| User | `trustify.user@example.com`, `trustify.user2@example.com` | `Trustify@123` |

## License

[MIT](LICENSE) © Phuc Truong Le Vinh
