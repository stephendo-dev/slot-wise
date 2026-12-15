# SlotWise

Online booking for small service businesses: a booking page for customers, a calendar for every staff member, and one dashboard for the owner.

**Live demo: [slot-wise-xi.vercel.app](https://slot-wise-xi.vercel.app)**, then **Try as business owner**.

A portfolio project by [Stephen Do](https://www.upwork.com/freelancers/~013960591e075236da).

A salon, tutor, clinic or consultant signs up, adds staff, services and working hours, and gets a public booking page. Customers pick a service, a staff member or "anyone", and a free time slot, and book without an account; a private link lets them cancel. The owner sees the day's bookings per staff member, and each staff member sees their own. Every business's data is invisible to every other one, and the database itself refuses a double booking. **Try as business owner** on the landing page opens a seeded demo salon in one click; the demo is restored to its seed every night.

The API runs on a free instance that sleeps when idle: the first click after a quiet spell can take up to a minute while it wakes.

| Landing page                                                                            | Booking page                                                                 |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ![Landing page](docs/screenshots/landing.png)                                           | ![Booking page: service, staff and free times](docs/screenshots/booking.png) |
| **Confirmation**                                                                        | **Owner dashboard**                                                          |
| ![Booking confirmation with the private cancel link](docs/screenshots/confirmation.png) | ![Bookings of one day, grouped by staff](docs/screenshots/dashboard.png)     |

## Stack

- **Web**: Next.js 16 (App Router), TypeScript, Tailwind CSS, on Vercel
- **API**: NestJS 12, TypeScript, Drizzle ORM, argon2, as a Docker image on Render
- **Database**: PostgreSQL on Neon; an exclusion constraint blocks overlapping bookings
- **Shared**: types and Zod schemas used by both
- **Quality**: Vitest unit and API tests against a real Postgres, a Playwright booking test, oxlint and ESLint, Prettier, `pnpm audit`, Lighthouse CI with a 95 budget on every push

## Architecture

```mermaid
flowchart LR
  visitor([Visitor]) --> web["Vercel<br/>Next.js web app"]
  web -- "/api/* rewrite<br/>(session cookie stays on the web origin)" --> api["Render<br/>NestJS API (Docker)"]
  api --> db[("Neon<br/>PostgreSQL")]
  subgraph actions [GitHub Actions]
    ci[CI: checks, tests, Lighthouse] --> deploy[Deploy: migrate, API image, web, smoke check]
    reset[Daily demo reset 03:00 UTC]
  end
  deploy -- migrations --> db
  deploy -- "image (GHCR) via deploy hook" --> api
  deploy -- "vercel deploy --prebuilt" --> web
  reset -- "POST /demo/reset" --> api
```

## Payments (Stripe, test mode)

**Deposits.** An owner on Pro sets a deposit on any service. Booking it holds the slot as _awaiting payment_ (the database's overlap rule counts a hold like a booking) and sends the customer to Stripe's hosted Checkout. The booking is confirmed only when SlotWise has verified the payment with Stripe: through the signed `checkout.session.completed` webhook, or, when the customer is back before the webhook (the free API instance may be asleep), by asking Stripe about that session. Both paths run one idempotent step, and every webhook event id is stored, so a repeated event changes nothing. A hold not paid within about 30 minutes (Stripe's shortest Checkout expiry) ends and frees the slot, with or without the `checkout.session.expired` webhook. The dashboard shows each booking's deposit as paid, awaiting, not paid, or paid after the slot was taken (to refund in Stripe).

**Plans.** Free: up to 2 active staff, no deposits. Pro, $19 a month: unlimited staff and deposits. The owner upgrades through Stripe Checkout and changes the card or cancels in Stripe's customer portal; `customer.subscription.*` webhooks keep the plan in step, and an older event never undoes a newer one. The demo salon is on Pro, and its _Colour_ service asks for a $10 deposit.

**Try it** with the test card `4242 4242 4242 4242`, any future date and any CVC: book _Colour_ on the demo's booking page, or sign up and upgrade your own business. No real money moves.

**Set-up.** All Stripe calls go through one gateway in the API (`apps/api/src/payments`); the tests use a fake for it, and sign their own webhook payloads so the signature check runs as in production. In the Stripe test dashboard: create a product "SlotWise Pro" with a $19 monthly price (`STRIPE_PRO_PRICE_ID`), and a webhook endpoint at `https://<API>/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `customer.subscription.created`, `.updated` and `.deleted` (its signing secret is `STRIPE_WEBHOOK_SECRET`). The web app needs no Stripe key. Without the keys the API still runs, and the deposit and plan endpoints answer 503.

## Deploy

A green CI run of a push to `main` starts `.github/workflows/deploy.yml`: it applies the migrations to production, builds and pushes the API image to GHCR, deploys that image on Render and waits until `/health` reports the new commit, deploys the web app on Vercel, then checks `/api/health` through the web URL. `.github/workflows/demo-reset.yml` restores the demo every day at 03:00 UTC.

Configuration, names only (values live in GitHub, Render and Vercel, never in the repository):

| Where              | Names                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Secrets     | `DATABASE_URL`, `RENDER_DEPLOY_HOOK_URL`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `DEMO_RESET_SECRET`                                                           |
| GitHub Variables   | `API_URL` (Render service), `WEB_URL` (Vercel production)                                                                                                                     |
| Render environment | `DATABASE_URL`, `DEMO_RESET_SECRET`, `PROXY_SECRET`, `CLIENT_ADDRESS_HEADER=cf-connecting-ip`, `WEB_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PRICE_ID` |
| Vercel env         | `API_URL`, `PROXY_SECRET`                                                                                                                                                     |

The image runs anywhere Docker does: `docker build -f apps/api/Dockerfile .` from the repository root.

Live landing page, Lighthouse on mobile (2026-12-15, three runs): Performance 100, Accessibility 100, Best Practices 100, SEO 100. CI also checks the production build with a 95 budget on every push.

## Run locally

Needs Node 24 and pnpm 12.

```bash
pnpm install
pnpm dev          # web on http://localhost:3000, API on http://localhost:4000
```

The API needs PostgreSQL. It runs on [Neon](https://neon.com): link the project with `neon init`, which writes `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to `.env.local`, and work on a development branch (`neon checkout dev --create`), not `production`. Then apply the migrations:

```bash
pnpm db:migrate   # reads .env.local; DATABASE_URL_UNPOOLED, else DATABASE_URL
```

Change the schema in `apps/api/src/db/schema.ts`, then `pnpm --filter api db:generate` writes a SQL migration to `apps/api/drizzle/`.

The API tests never touch Neon. They use a throwaway Postgres in Docker:

```bash
pnpm db:up        # Postgres on localhost:5432
pnpm db:migrate:test   # the test database only, never Neon
pnpm test
pnpm db:down
```

`GET /health` on the API returns the version and `database: up`, or `503` and `database: down`.

Auth: `POST /auth/signup`, `/auth/login`, `/auth/logout` and `GET /auth/me`. A session is a random token in an httpOnly, Secure, SameSite=Lax cookie; the database keeps only its SHA-256. Passwords are hashed with argon2id at OWASP's minimum (19 MiB, 2 passes, 1 lane), so a login stays under a second on the free 0.1 CPU instance; an older hash is replaced on the next login. Failed logins are limited to 5 per client address and email in 15 minutes, and the demo login to 20 per address in 15 minutes. Behind Vercel and Cloudflare the API keys these limits on the address that the web app's proxy forwards with a shared secret (`apps/web/src/proxy.ts`), or else on Cloudflare's `cf-connecting-ip`, so a client cannot pick its own address.

Checks, as CI runs them:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e     # Playwright books through the page (needs pnpm build, pnpm db:up, pnpm db:migrate:test and Chrome)
pnpm lighthouse   # runs against the production build
pnpm screenshots  # retakes docs/screenshots (needs pnpm build, pnpm db:up, pnpm db:migrate:test)
```

## Layout

```
apps/web         Next.js app
apps/api         NestJS API
packages/shared  shared types and helpers
```

Environment variables: see `.env.example`. Secrets never go into the repository.
