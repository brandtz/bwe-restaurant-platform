# BWE Restaurant Platform

Multi-tenant ordering backend that powers branded online ordering for independent restaurants. One engine, infinite storefronts. Each restaurant gets a branded web storefront and native mobile apps that talk to this shared API.

**First tenant:** Tacos Pirekua (Springfield, OR).

## Stack

- Node.js 20 LTS + Fastify 4 + TypeScript
- Drizzle ORM + PostgreSQL (Neon serverless)
- JOSE for JWT (the `jsonwebtoken` package is banned)
- Stripe Connect (Express accounts per tenant)
- Cloudflare R2 for menu image assets
- Twilio for OTP/SMS notifications
- Render Web Service for hosting

## Architectural rules (locked — do not relitigate)

1. **Multi-tenancy:** shared DB, `restaurant_id` on every tenant table.
2. **Tenant firewall:** service layer only. `requireRestaurantContext()` runs before any service method. `restaurant_id` NEVER comes from the request body — always from the session.
3. **Transactions:** any write touching more than one table uses a Drizzle transaction.
4. **Money:** integer cents only. Never float, never string.
5. **IDs:** UUID everywhere.
6. **Deletes:** soft only (`deletedAt`). Audit rows are immutable.
7. **Audit logging:** every DB write calls `AuditService.log()` in the same transaction.
8. **Error taxonomy:** typed errors only — see `src/errors/index.ts`. Nothing new outside that file.
9. **API layers:** route → service → ORM → DB. No skipping.
10. **Logging:** structured JSON via pino. Tokens, passwords, and PII are redacted.

## Setup

```bash
pnpm install
cp .env.example .env
# Fill DATABASE_URL (Neon dev branch), JWT_SECRET, OTP_SECRET, SECRETS_ENCRYPTION_KEY (32-byte hex)

# Generate migrations from schema
pnpm db:generate

# Apply migrations (against the URL in .env)
pnpm db:migrate

# Seed Tacos Pirekua menu (idempotent)
pnpm seed:tacos-pirekua

# Run dev server
pnpm dev
```

Generate a 32-byte hex secret quickly:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Migrations

Migrations live in `drizzle/`. Generate from schema, then commit both schema and migration files.

```bash
pnpm db:generate
```

**Do not** run `pnpm drizzle-kit push` against staging or production. It's destructive and intentionally not wired in `package.json`. Use the migrate script.

## Deploying to Render

1. Push this repo to GitHub.
2. In Render → New → Blueprint → point at this repo. It picks up `render.yaml`.
3. Set the secrets marked `sync: false` in `render.yaml` via the Render dashboard.
4. Connect a Neon Postgres branch; paste its connection string into `DATABASE_URL`.
5. First deploy will run `npm install && npm run build`, then `npm run start`.
6. Hit `/healthz` to confirm.

## API surface (Phase 1)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | /healthz | none | Liveness |
| GET | /restaurants/:slug | none | Tenant metadata |
| GET | /restaurants/:slug/menu | none | Full menu tree |
| POST | /restaurants/:slug/orders | none (guest checkout) | Create order + PaymentIntent |
| GET | /restaurants/:slug/orders/:orderId | none (by id only) | Order status polling |
| POST | /auth/otp/request | none | Request login OTP |
| POST | /auth/otp/verify | none | Verify OTP, return JWT |
| POST | /admin/stripe/onboarding-link | staff | Stripe Connect onboarding link |
| POST | /admin/clover/sync | staff | Trigger Clover menu sync |
| PATCH | /admin/menu-items/:itemId/availability | staff | 86 an item |
| POST | /admin/orders/:orderId/clover-inject | staff | Manual Clover injection retry |
| GET | /admin/orders | staff | Recent orders |
| POST | /super/tenants | super_admin | Provision a tenant |
| GET | /super/tenants | super_admin | List tenants |
| POST | /super/tenants/clover | super_admin | Set Clover credentials (encrypted at rest) |
| POST | /webhooks/stripe | signed | PaymentIntent succeeded → mark paid + inject to Clover |
| POST | /webhooks/clover | signed | Clover inventory change (TODO: trigger sync) |

## Tenant provisioning runbook

See `docs/PROVISIONING.md` (top-level workspace) for the end-to-end onboarding sequence per new restaurant.
