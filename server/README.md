# Twiggy Genie API

The backend is an independent Express 4 and TypeScript application in `server/`. Its Express application factory, HTTP routes, environment parsing, and Prisma database client are separated so HTTP behavior can be tested without opening a listening port. PostgreSQL models and application features are intentionally not defined in this stage.

## Prerequisites

- Node.js 20.19+ or 22.12+ (Node.js 22 is recommended)
- npm
- A PostgreSQL instance you can connect to

Docker and Docker Compose were not available when this backend was created, so no Compose service is included. Use an existing local or hosted PostgreSQL instance. For local PostgreSQL, create a database named `twiggy_genie`, then set `DATABASE_URL` to a PostgreSQL connection string for that database. Do not commit credentials.

## Environment configuration

Copy `.env.example` to `.env` and replace the connection-string placeholders with the credentials for your PostgreSQL instance:

```sh
cp .env.example .env
```

Required:

- `DATABASE_URL`: PostgreSQL connection URL, for example `postgresql://USER:PASSWORD@localhost:5432/twiggy_genie?schema=public`

Optional:

- `PORT`: HTTP port (default `3000`; valid range `1`–`65535`)
- `NODE_ENV`: `development`, `test`, or `production` (default `development`)

Configuration is validated with Zod at process startup. Validation errors identify invalid variable names and requirements without printing the supplied values.

## Install and develop

```sh
npm install
npm run dev
```

The API listens on the configured port. The readiness check makes a database query when requested; startup itself does not require the database to be reachable.

## Build and production startup

```sh
npm run build
npm start
```

The build generates the Prisma client and compiles TypeScript to `dist/`. `npm start` runs the compiled server. The process handles `SIGINT` and `SIGTERM` by closing the HTTP server and disconnecting Prisma.

## Health endpoints

- `GET /api/health` returns `200` with `{"status":"ok","service":"twiggy-genie-api"}`.
- `GET /api/health/ready` returns `200` when PostgreSQL accepts a query, or `503` with a generic unavailable status when it does not.

The readiness response does not include credentials, connection details, or internal errors.

## Prisma and sample data

The Prisma schema uses PostgreSQL and contains the current user, profile,
restaurant, dish, cart, and order models. The migration history creates the
initial schema and adds the required `Dish.cuisine` column.

```sh
npm run prisma:generate
npm run prisma:migrate:dev
npm run prisma:migrate:deploy
npm run prisma:studio
```

Migration and Studio commands require a configured, reachable database.
`prisma:migrate:dev` is for local development; use `prisma:migrate:deploy` to
apply committed migrations in a deployment environment. Stop if Prisma reports
unexpected schema drift or proposes a reset.

`prisma/sample-data.json` contains synthetic sample restaurants and dishes.
The create-only seed script skips exact matches and aborts on conflicts; it
does not update or delete existing records. Review `DATABASE_URL` carefully
before running it, since seeding writes to that database:

```sh
NODE_OPTIONS='--require dotenv/config' npx tsx prisma/seed.ts
```

## Tests and checks

```sh
npm run typecheck
npm test
npm run build
```

The tests use an injected database check and do not need PostgreSQL. They cover health, readiness failure, unknown routes, malformed JSON, and environment validation. A successful real database readiness check is an integration check and requires PostgreSQL to be running with a valid `DATABASE_URL`.

## Known limitations

The backend currently provides the foundation, health endpoints, schema,
migrations, and sample-data seed. It does not yet include authentication,
commerce APIs, an MCP server/tools, or AI integration. Production deployment,
database provisioning, and production CORS policy must be configured for the
chosen hosting environment; this API does not enable permissive CORS.
