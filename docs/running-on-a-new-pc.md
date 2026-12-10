# Running this project on a new PC

A step-by-step walkthrough for setting the Library Management System up on a
machine that has never seen it — the version to follow during a live
demonstration. [`installation.md`](installation.md) is the fuller reference;
this is the path through it with nothing optional in the way.

Commands are given for **Windows PowerShell**, which is what a Windows machine
opens by default. On macOS or Linux the only differences are noted.

Allow about **twenty minutes** the first time, most of it waiting for the
PostgreSQL installer.

---

## Contents

- [What has to be installed first](#what-has-to-be-installed-first)
- [1. Install Node.js](#1-install-nodejs)
- [2. Install PostgreSQL](#2-install-postgresql)
- [3. Download the project](#3-download-the-project)
- [4. Install the dependencies](#4-install-the-dependencies)
- [5. Create the two databases](#5-create-the-two-databases)
- [6. Write the configuration file](#6-write-the-configuration-file)
- [7. Build the database](#7-build-the-database)
- [8. Start it](#8-start-it)
- [9. Sign in](#9-sign-in)
- [10. Run the tests](#10-run-the-tests)
- [Shutting down and starting again](#shutting-down-and-starting-again)
- [When something goes wrong](#when-something-goes-wrong)
- [The no-installation alternative](#the-no-installation-alternative)

---

## What has to be installed first

Three things, none of which a typical machine has all of:

| | Why | Check it with |
| --- | --- | --- |
| **Node.js 20+** | Runs the server | `node --version` |
| **PostgreSQL 14+** | Stores everything | `psql --version` |
| **Git** | Downloads the project | `git --version` |

Run all three checks first. Anything that answers with a version number is
already installed and that step can be skipped.

```powershell
node --version; psql --version; git --version
```

If a command is not recognised, that tool is missing — or it is installed but
not on the `PATH`, which for PostgreSQL is common and is dealt with in step 2.

---

## 1. Install Node.js

Download the **LTS** installer from <https://nodejs.org> and accept every
default. Git is bundled with the Windows installer's optional tools, but it is
simpler to take it separately from <https://git-scm.com/download/win>, again
accepting the defaults.

**Close and reopen PowerShell afterwards.** An open terminal does not pick up a
`PATH` change, and this is the single most common reason a freshly installed
tool is "not recognised".

```powershell
node --version
```

Expect `v20.x` or newer.

---

## 2. Install PostgreSQL

Download the Windows installer from
<https://www.postgresql.org/download/windows/> and run it.

Three things in the wizard matter; everything else can stay as it is:

1. **The password you set for the `postgres` user.** Write it down. It goes
   into the configuration file in step 6, and there is no way to recover it
   later without resetting it.
2. **The port**, which should stay `5432`.
3. **Stack Builder** at the end is not needed. Untick it.

Then reopen PowerShell and check:

```powershell
psql --version
```

**If that says the command is not recognised**, PostgreSQL installed correctly
but did not add itself to the `PATH`. Add it for this terminal:

```powershell
$env:PATH += ";C:\Program Files\PostgreSQL\17\bin"
```

Change `17` to the version you installed. To make it permanent, search Windows
for *Edit the system environment variables* → **Environment variables** →
select **Path** → **Edit** → **New** → paste the same folder.

---

## 3. Download the project

```powershell
cd ~\Desktop
```

```powershell
git clone https://github.com/dilmurod-tolipov/rep_for_UDE5007CM.git
```

```powershell
cd rep_for_UDE5007CM
```

That creates a folder on the Desktop with the whole project in it, about 5 MB.

Downloading the ZIP from GitHub instead works just as well — **Code** →
**Download ZIP** → extract — but then there is no git history to show, and the
history is part of what is being marked.

---

## 4. Install the dependencies

```powershell
npm install
```

This reads `package.json` and downloads roughly 300 packages into a
`node_modules` folder. It takes a minute or two on a good connection and prints
a summary when it finishes. Warnings are normal; errors are not.

Nothing is installed globally. Everything lands inside the project folder, so
removing the folder removes every trace of it.

---

## 5. Create the two databases

One for the application, one for the tests. The test suite **drops every table
in its database on every run**, so it must never be the same one.

```powershell
createdb -U postgres library
```

```powershell
createdb -U postgres library_test
```

Each prompts for the `postgres` password from step 2. Nothing is printed on
success, which is correct.

If `createdb` is not available, do the same from inside `psql`:

```powershell
psql -U postgres -c "CREATE DATABASE library; CREATE DATABASE library_test;"
```

---

## 6. Write the configuration file

The project ships `.env.example`, a template with every setting documented.
Copy it to `.env`, which is the file the application actually reads:

```powershell
Copy-Item .env.example .env
```

On macOS or Linux: `cp .env.example .env`

`.env` is deliberately **not** in the repository — it holds the database
password and the signing key — which is why this step is manual.

Now generate a signing key for the authentication tokens:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Open `.env` in any editor (`notepad .env`) and set three values:

```ini
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/library
TEST_DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/library_test
JWT_SECRET=paste_the_long_string_from_the_command_above
```

Replace `YOUR_PASSWORD` with the password from step 2 in **both** lines. Leave
`PGSSL=false`: that is for managed databases, and a local PostgreSQL does not
use TLS.

Every other setting already has a working default — the loan period, the fine
rate, the borrowing limit, the rate limits. They are listed with explanations
in the [README](../README.md#environment-variables), and changing one is a
good thing to demonstrate.

---

## 7. Build the database

```powershell
npm run db:setup
```

One command, four steps, and it says what it is doing:

| Step | What it does |
| --- | --- |
| `db:migrate` | Creates the five tables with their constraints, indexes and triggers |
| `db:seed` | Loads 7 sections and 32 books with their cover images |
| `db:seed:users` | Creates the librarian and member accounts |
| `db:seed:demo` | Adds 11 members and 28 loans, some overdue, some returned late |

Expected output, ending with:

```
[seed] categories: 7, books: 32
[seed:users] librarian@library.test (librarian), id 1
[seed:users] member@library.test (member), id 2
[seed:demo] members added: 11
[seed:demo] loans added: 28 (0 already there or unavailable)
[seed:demo] now: 12 members, 12 out on loan, 3 overdue, $10.75 charged
```

That last line is the one to point at: the system now has a history, so the
overdue colouring, the fines and the member register all have something real to
show. Without it everything works and every figure is zero.

All four steps are safe to run again. `npm run db:reset` throws it all away and
starts from an empty database.

---

## 8. Start it

```powershell
npm start
```

It prints the address it is listening on. Open <http://localhost:3000>.

If anything looks wrong, check <http://localhost:3000/api/health> first. It
answers `"database": "connected"` only when PostgreSQL can actually be queried,
which separates "the server is broken" from "the database is not reachable" in
one glance.

`npm run dev` does the same but restarts on every file change, which is useful
while editing and distracting during a demonstration.

---

## 9. Sign in

The sign-in page lists the two demonstration accounts. Their passwords are in
`DEMO_ACCOUNTS.md`, which is kept out of the repository on purpose — a
librarian account with a published password on a publicly reachable site would
let any visitor empty the catalogue.

On a **fresh local install** the passwords are the published development
defaults instead:

| Account | Email | Password |
| --- | --- | --- |
| Librarian | `librarian@library.test` | `Librarian#2026` |
| Member | `member@library.test` | `Member#2026` |

The eleven seeded members all share `Library-Demo-2026!`.

These defaults are published deliberately, and the seed script **refuses** to
use them when `NODE_ENV=production`: a deployment must supply
`SEED_LIBRARIAN_PASSWORD` and `SEED_MEMBER_PASSWORD` or it will not create the
accounts at all.

### What to show, in an order that builds

1. **As a visitor** — the catalogue, searching, filtering by section, the
   *on the shelf now* toggle. No account needed: a visitor can browse before
   joining.
2. **Join the library** — register a new account, and let the password
   checklist fail once on purpose. The weak password is refused by the server,
   not only by the page.
3. **As a member** — borrow a title and watch the copy count drop without a
   reload; **My loans** with the due dates; return it.
4. **As the librarian** — sign out, sign back in as staff. Point out what has
   changed: no *My loans* in the navigation, and the catalogue now offers
   *Issue it at the desk* instead of *Borrow this title*. Staff run the
   library; they do not borrow from it.
5. **The staff desk** — the five figures, the overdue loans tinted red with
   their fines, **Issue a book** to a member by name, add and edit a title,
   then try to delete one that has been borrowed and show the refusal.
6. **Members** — the register, open a record to see someone's whole history,
   suspend an account and then try to sign in as them. `ivan.petrov@example.com`
   is already suspended, so it can be shown without changing anything.
7. **Activity** — everything just done, recorded with a name against it.
8. **Responsiveness and accessibility** — narrow the window to a phone width;
   press Tab from the top of the page to reveal *Skip to content*.

---

## 10. Run the tests

```powershell
npm test
```

Expect `Tests: 165 passed, 165 total` in about a minute and a half.

This is worth showing. The suite talks to a real PostgreSQL rather than a
mocked one, so what passes is the actual SQL, the actual constraints and the
actual transactions.

Three guards run before a single test does, because the suite drops every table
in the database it is given: `TEST_DATABASE_URL` must be set, it must differ
from `DATABASE_URL`, and its name must end in `test`. Any one of them failing
stops the run.

```powershell
npm run test:coverage
```

adds a coverage report — roughly 90% of statements in `src/`.

---

## Shutting down and starting again

**Ctrl+C** in the terminal stops the server. PostgreSQL keeps running as a
Windows service, which is what you want: the data is still there next time.

Coming back to it later is two commands:

```powershell
cd ~\Desktop\rep_for_UDE5007CM; npm start
```

Nothing needs reinstalling or reseeding. To wipe the data and start fresh,
`npm run db:reset` then `npm run db:setup`.

---

## When something goes wrong

| What you see | What it means |
| --- | --- |
| `'node' is not recognised` | Node is not installed, or PowerShell was open during the install. Close it and open a new one |
| `'psql' is not recognised` | PostgreSQL is installed but not on the `PATH` — see step 2 |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running. Search Windows for *Services*, find `postgresql-x64-17`, and start it |
| `password authentication failed for user "postgres"` | The password in `.env` does not match the one set during installation |
| `database "library" does not exist` | Step 5 was skipped, or it was created under a different user |
| `Missing required environment variable DATABASE_URL` | `.env` does not exist, or the line is commented out. It must be in the project root, named exactly `.env` |
| `JWT_SECRET must be at least 32 characters` | The placeholder in `.env.example` is still there — generate a real one |
| `EADDRINUSE: address already in use :::3000` | Something is already on port 3000, probably an earlier copy of this server. Close it, or set `PORT=3001` in `.env` |
| `relation "books" does not exist` | The tables were never created. Run `npm run db:setup` |
| The page loads but is unstyled | `npm install` did not finish. Run it again and watch for errors |

More detail on each is in
[`installation.md`](installation.md#troubleshooting).

---

## The no-installation alternative

If PostgreSQL cannot be installed on the machine — a locked-down lab PC, for
instance — the application can run against a free cloud database instead. Only
two steps change:

- **Step 2 and 5** become: create a free project at <https://neon.tech>, and
  copy its **pooled** connection string.
- **Step 6** becomes: paste that string as `DATABASE_URL` and set `PGSSL=true`.

Everything else is identical. The trade-off is that it needs an internet
connection and the connection string contains a password, so it should not be
left on screen while recording.

The deployed copy at <https://rep-for-ude-5007-cm.vercel.app> is the same code
against exactly this arrangement, and is the fallback if a live install goes
wrong mid-demonstration.
