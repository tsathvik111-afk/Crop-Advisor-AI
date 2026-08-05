# AgriSense Crop Advisory

AgriSense is a mobile-first field journal and crop advisory workspace for farmers in India.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/agrisense/src/App.tsx` — frontend routes, advisory forms, dashboard, history, profile, and chat
- `artifacts/agrisense/src/index.css` — AgriSense visual language and responsive theme
- `artifacts/api-server/src/routes/agrisense.ts` — profile, advisory, history, feedback, and chat API
- `lib/api-spec/openapi.yaml` — source-of-truth API contract
- `lib/db/src/schema/agrisense.ts` — PostgreSQL tables for profiles, advisories, feedback, and chat

## Architecture decisions

- The frontend uses generated API hooks from the OpenAPI contract rather than hand-written request types.
- The server owns advisory generation and persistence; the browser never receives an AI provider credential.
- The app uses a transparent server-side advisory engine for the runnable MVP, leaving the provider boundary ready for a live Gemini connection.
- User-scoped records are keyed by a request user identifier so the API can be connected to managed auth without changing the client contract.

## Product

- Public landing page with farmer-focused value proposition
- Dashboard with field readiness, confidence, recent activity, and advisory entry points
- Profile editing for location, soil, acreage, and preferred language
- Seven advisory desks: crop recommendation, soil health, pest diagnosis, irrigation, fertilizer, market timing, and government schemes
- Searchable advisory history with detail views and feedback
- Agriculture-only chat assistant with persisted messages and off-topic redirection

## User preferences

No additional preferences recorded.

## Gotchas

- Run API codegen after every OpenAPI change.
- `integer` OpenAPI fields currently produce an incompatible `zod.int()` call in this workspace's Zod version; use numeric fields and validate integer semantics in route logic when needed.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
