# Library Management System

A web application for running a small library: a public catalogue, member
accounts, borrowing and returning, overdue fines, and an administrative desk
for library staff.

Coursework for **UDE5007CM Web Development** (Coventry University Group).

**Live application: <https://rep-for-ude-5007-cm.vercel.app>**

---

## Running it

Three ways, easiest first. Pick one.

### 1. Don't run it — open it

<https://rep-for-ude-5007-cm.vercel.app>

Nothing to install. This is the same code as in this repository, deployed on
Vercel with its database on Neon.

It is a free plan running as a serverless function, so the first request after
a quiet spell takes a second or two while an instance starts. Everything after
that is immediate.

### 2. Run it on your own computer, with nothing installed

If the computer has [Node.js](https://nodejs.org) (version 20 or newer) and
nothing else — **no PostgreSQL, no configuration, no administrator rights**:

```
git clone https://github.com/dilmurod-tolipov/rep_for_UDE5007CM.git
```

Then **double-click `START-HERE.cmd`** in the folder that appears, or run
`.\START-HERE.cmd` from a terminal. Open <http://localhost:3000> when it says
it is ready.

Use an **ordinary** window, not an administrator one: PostgreSQL refuses to
run with administrative rights, as a safety rule of its own. Nothing here
needs them.

That one file is deliberate. Windows disables PowerShell scripts by default
and npm is installed as one, so `npm install` fails on a computer that has
never been used for development — which is the computer this route is written
for. A `.cmd` file runs through the Command Prompt, where no such policy
applies, and it changes no setting on the machine. To type the commands
yourself instead, use `npm.cmd install` and `npm.cmd run start:here`;
[`docs/installation.md`](docs/installation.md#running-scripts-is-disabled-on-this-system)
explains why `npm.cmd` and not `npm`.

`npm run start:here` runs a private copy of PostgreSQL out of the project
folder, builds the database, fills it with 32 books, 13 accounts and a history
of loans, and starts the application. The first run downloads that copy of
PostgreSQL, about 113 MB, and takes a couple of minutes; after that it starts
in seconds. The sign-in page shows the demonstration passwords when the site is
running on your own machine.

Nothing is installed system-wide and no administrator rights are needed. The
data goes in a `.localdb` folder inside the project, except when the project
is in a synced folder — OneDrive, Dropbox, Google Drive — where a sync client
and a running database interfere with each other; there it goes to your local
application data instead, and the command prints the path. Delete that folder
to start over.

### 3. Run it against a PostgreSQL you installed yourself

This is the ordinary development setup, and the one the test suite needs.
[`docs/installation.md`](docs/installation.md) covers it step by step,
including installing PostgreSQL in the first place.

```
npm install
npm run db:setup
npm start
```

with a `.env` copied from `.env.example` and `DATABASE_URL` and `JWT_SECRET`
filled in first. The guide gives the Windows commands for each step.

---

## What it does

**Anyone** can browse the catalogue, search by title, author or ISBN, filter by
section, and see what is on the shelf — without an account.

**Members** register, borrow up to five titles for fourteen days, see what they
have out and what it is costing them, and return it. Fines accrue at 25c a day
to a cap of $20.

**Library staff** work a desk: issue a book to a member standing in front of
them, add, edit and withdraw titles, manage sections, see every loan, mark
returns and charge fines, run a member register where accounts can be suspended
or promoted, and read an activity log of everything anybody changed.

Staff do not borrow. There is no *My loans* page for them, and the API refuses
a loan on a staff account — they issue books to members instead.

---

## Technology

| Layer | Choice |
| --- | --- |
| Runtime | Node.js 20+, Express 4 |
| Database | PostgreSQL 14+, accessed with `pg` and parameterised SQL |
| Authentication | JSON Web Tokens in an httpOnly cookie, bcrypt password hashes |
| Frontend | Bootstrap 5 and ES modules, no build step, no framework |
| Tests | Jest and Supertest, against a real PostgreSQL |
| Hosting | Vercel (serverless), database on Neon |

No ORM and no frontend framework: both decisions are argued in
[`docs/design-notes.md`](docs/design-notes.md).

---

## Accounts

A fresh local install creates these. They are development defaults, published
deliberately, and the seeding script **refuses** to use them when
`NODE_ENV=production`.

| Account | Email | Password |
| --- | --- | --- |
| Librarian | `librarian@library.test` | `Librarian#2026` |
| Member | `member@library.test` | `Member#2026` |

The eleven seeded demonstration members all use `Library-Demo-2026!`.
`ivan.petrov@example.com` is suspended on purpose and will not sign in — that
is the suspension feature, not a broken password.

The deployed site uses different passwords, which are not in this repository.

---

## Documentation

| Document | What it covers |
| --- | --- |
| [`docs/installation.md`](docs/installation.md) | Installing and running it, from a machine with nothing on it |
| [`docs/user-guide.md`](docs/user-guide.md) | Using the application, for members and for staff |
| [`docs/api.md`](docs/api.md) | Complete REST API reference |
| [`docs/design-notes.md`](docs/design-notes.md) | Why it is built this way: security, schema, API, deployment |
| [`docs/er-diagram.md`](docs/er-diagram.md) | The database schema and the reasoning behind its shape |
| [`docs/test-plan.md`](docs/test-plan.md) | Testing approach, coverage, findings and known gaps |

---

## Commands

| Command | What it does |
| --- | --- |
| `npm run start:here` | Runs everything with nothing installed: private database, seeded data, application |
| `npm start` | Starts the server against the `DATABASE_URL` in `.env` |
| `npm run dev` | The same, restarting on file changes |
| `npm run db:setup` | Builds the schema and loads the catalogue, accounts and demonstration data |
| `npm run db:reset` | Drops everything, ready for `db:setup` again |
| `npm test` | 165 tests against a real PostgreSQL |
| `npm run test:coverage` | The same, with a coverage report |

---

## Environment variables

Only needed for routes 2 and 3 above. `npm run start:here` sets everything
itself.

All configuration is supplied through environment variables; no secret is committed
to version control. See [`.env.example`](.env.example) for the full list.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development` or `production` |
| `PORT` | Port the HTTP server binds to |
| `DATABASE_URL` | PostgreSQL connection string |
| `PGSSL` | `true` when the database requires TLS (managed hosting) |
| `PGSSL_NO_VERIFY` | `true` only for a provider with a self-signed certificate |
| `PGPOOL_MAX` | Maximum pooled PostgreSQL connections (default 10) |
| `BCRYPT_ROUNDS` | bcrypt cost factor (default 12) |
| `JWT_SECRET` | Signing key for authentication tokens |
| `JWT_EXPIRES_IN` | Token lifetime, e.g. `2h` (default `2h`) |
| `CORS_ORIGINS` | Comma separated list of allowed browser origins |
| `LOAN_PERIOD_DAYS` | Days a loan runs before it is due (default 14) |
| `MAX_ACTIVE_LOANS` | Open loans one member may hold (default 5) |
| `FINE_PER_DAY_CENTS` | Fine per whole day overdue (default 25) |
| `FINE_CAP_CENTS` | Maximum fine for one loan (default 2000) |
| `RATE_LIMIT_WINDOW_MINUTES` | Rate limit window (default 15) |
| `RATE_LIMIT_API_MAX` | Requests per window per IP across the API (default 300) |
| `RATE_LIMIT_AUTH_MAX` | Failed sign-in attempts per window per IP (default 10) |
| `TEST_DATABASE_URL` | Separate database the test suite rebuilds on every run |
| `SEED_LIBRARIAN_PASSWORD` | Password for the demonstration librarian account; required in production |
| `SEED_MEMBER_PASSWORD` | Password for the demonstration member account; required in production |
| `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL` | Set by Vercel. Added to the CORS allow-list automatically, with the scheme supplied |

---

## Project layout

```
src/
  server.js        process start-up and graceful shutdown
  app.js           Express application, middleware pipeline, route mounting
  config/env.js    environment variable loading, validation and defaults
  db/index.js      PostgreSQL pool, parameterised query and transaction helpers
  routes/          Express routers, mapping URLs to controllers
  controllers/     request handling and response shaping
  services/        reusable logic: password hashing, token issuing, loan policy
  middleware/      authentication, authorisation, validation, error handling
  repositories/    all SQL, one module per table group
  validators/      express-validator rule sets per endpoint
  utils/           AppError and small shared helpers
db/
  schema.sql       tables, constraints, indexes and triggers
  seed.sql         the catalogue: 7 sections and 32 books
  drop.sql         teardown used by npm run db:reset
scripts/
  start-here.js    the no-installation route: private PostgreSQL, seed, start
  migrate.js       applies the schema
  deploy.js        schema, catalogue and accounts, run before a deploy
  copy-vendor.js   copies Bootstrap into public/vendor for the static host
  seed.js          loads the catalogue
  seed-users.js    creates the two demonstration accounts
  seed-demo.js     members, loans and history, so the desk has figures
public/            the frontend: pages, styles, ES modules, images, fonts
api/
  index.js         Vercel entry point: exports the Express app as a handler
vercel.json        the deployment as code
docs/              installation, user guide, API, design notes, schema, tests
tests/
  setup/           test environment guards, schema build, per-test reset
  helpers/         fixtures and a Supertest sign-in helper
  *.test.js        one suite per area
```

---

## Licence

Submitted as academic coursework. Not licensed for reuse.
