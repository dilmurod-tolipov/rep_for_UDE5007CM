# Installation guide

How to get the Library Management System running on a new machine, from a bare
checkout to a working application with data in it.

> Setting it up on a machine that has nothing installed — no Node, no
> PostgreSQL — is covered step by step, with Windows commands, in
> [`running-on-a-new-pc.md`](running-on-a-new-pc.md). This document is the
> reference: every option, the deployment notes, and the troubleshooting table.

## Requirements

| | Version | Notes |
| --- | --- | --- |
| Node.js | 20 or newer | Developed on 24.18.0. `node --version` |
| npm | 10 or newer | Ships with Node |
| PostgreSQL | 14 or newer | Local install, or a managed database such as Neon, Supabase or Render |
| Git | any | To clone |

No global npm packages are needed. Everything else is installed into the
project.

## 1. Clone and install

```bash
git clone https://github.com/dilmurod-tolipov/rep_for_UDE5007CM.git
cd rep_for_UDE5007CM
npm install
```

## 2. Create a database

### Option A — a local PostgreSQL

```bash
createdb library
createdb library_test     # for the test suite; see step 5
```

If `createdb` is not on your PATH, the same from inside `psql`:

```sql
CREATE DATABASE library;
CREATE DATABASE library_test;
```

The connection string is then
`postgresql://<user>:<password>@localhost:5432/library`.

### Option B — Neon (no local PostgreSQL needed)

1. Create a free project at [neon.tech](https://neon.tech). Pick a region near
   you; the project used `eu-central-1`.
2. Copy the **pooled** connection string from the dashboard. It looks like
   `postgresql://user:pass@ep-xxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require`.
3. For the test database, connect to the **direct** endpoint — the same host
   with `-pooler` removed — and run `CREATE DATABASE neondb_test;`. A pooled
   connection cannot create a database, which is an easy half-hour to lose.
4. Set `PGSSL=true` in the next step.

## 3. Configure

```bash
cp .env.example .env
```

Then edit `.env`. The three values that must be set:

```ini
DATABASE_URL=postgresql://user:password@localhost:5432/library
PGSSL=false          # true for Neon, Supabase, Render or any managed database
JWT_SECRET=          # see below
```

Generate a signing key:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Paste the output into `JWT_SECRET`. It must be at least 32 characters, and the
application refuses to start in production with anything shorter. Never commit
it: `.env` is in `.gitignore` and must stay there.

Every other variable has a working default. The full list, with what each one
does, is in the [README](../README.md#environment-variables).

## 4. Create the tables and load sample data

```bash
npm run db:setup
```

That is three steps in one — schema, catalogue, demonstration accounts:

```bash
npm run db:migrate      # creates tables, constraints, indexes, triggers
npm run db:seed         # 7 sections and 32 books
npm run db:seed:users   # librarian@library.test and member@library.test
npm run db:seed:demo    # 11 members and 28 loans, so the desk has figures
```

All three are safe to run again. `npm run db:reset` drops everything first and
starts over, which is the quickest way back to a clean state.

Expected output from the last two steps:

```
[seed:users] librarian@library.test (librarian), id 1
[seed:users] member@library.test (member), id 2
[seed:demo] members added: 11
[seed:demo] loans added: 28 (0 already there or unavailable)
[seed:demo] now: 12 members, 12 out on loan, 3 overdue, $10.75 charged
```

Without that last step the application runs perfectly and shows nothing: no
members, no loans, every figure on the staff desk a zero.

## 5. Run it

```bash
npm run dev      # restarts on file changes
npm start        # plain start, as in production
```

Open <http://localhost:3000>. Check <http://localhost:3000/api/health> first if
anything looks wrong: it returns `"database": "connected"` only when PostgreSQL
can actually be queried.

Sign in with:

| Account | Email | Password |
| --- | --- | --- |
| Librarian | `librarian@library.test` | `Librarian#2026` |
| Member | `member@library.test` | `Member#2026` |

These are development defaults, published here deliberately. A deployment sets
`SEED_LIBRARIAN_PASSWORD` and `SEED_MEMBER_PASSWORD` instead; the seed script
refuses to create the accounts with these defaults when `NODE_ENV=production`.

## 6. Run the tests (optional)

Add a second database to `.env`:

```ini
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/library_test
```

```bash
npm test
```

The suite drops and rebuilds every table in that database on each run, so it
**must not** be the same database as `DATABASE_URL`. Three guards enforce that
before any test executes: the variable must be set, it must differ from
`DATABASE_URL`, and its database name must end in `test`.

Expected: `Tests: 165 passed, 165 total`, in roughly 100 seconds against a
managed database, faster against a local one.

## Troubleshooting

**`Missing required environment variable DATABASE_URL`**
`.env` does not exist or is in the wrong place. It belongs in the project root,
beside `package.json`, not in `src/`.

**`ECONNREFUSED 127.0.0.1:5432`**
PostgreSQL is not running, or is on another port. Check with
`pg_isready -h localhost -p 5432`.

**`no pg_hba.conf entry for host ... SSL off`**
A managed database that requires TLS. Set `PGSSL=true`.

**`self-signed certificate in certificate chain`**
A provider presenting its own certificate. Set `PGSSL_NO_VERIFY=true` — but
only for that provider, and never for Neon, which uses public
certificate authorities. Turning off verification removes the protection
against a machine-in-the-middle.

**`password authentication failed for user`**
Wrong credentials in `DATABASE_URL`. If the password contains `@`, `/`, `:` or
`?`, it must be percent-encoded.

**`relation "books" does not exist`**
The schema has not been applied. Run `npm run db:migrate`.

**`EADDRINUSE: address already in use :::3000`**
Something is already on port 3000 — often a previous run that did not stop. Use
another port with `PORT=3001 npm run dev`, or stop the other process.

**The test suite refuses to start**
Read the message: it names which of the three guards failed. The commonest is
`TEST_DATABASE_URL` not being set at all.

**`CREATE DATABASE cannot run inside a transaction block` on Neon**
You are connected through the pooled endpoint. Use the direct one — the same
hostname with `-pooler` removed.

## Deploying

See the [Deployment section of the README](../README.md#deployment).
`vercel.json` in the project root defines the deployment. The manual steps are
entering the environment variables in the Vercel dashboard and running
`npm run db:deploy` once against the production database — on Vercel that is
deliberately not part of the build, because preview branches are built too and
a schema migration should not run from one.
