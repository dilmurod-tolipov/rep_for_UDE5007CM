# Test plan

How the Library Management System is tested, what is covered, what is not, and
what the testing found.

## Scope and approach

The suite is an **integration** suite by design: requests go through the real
Express application and the queries they make reach a real PostgreSQL database.
Nothing is mocked.

That is a deliberate choice rather than a shortcut. The correctness of this
application lives largely in its schema and its transactions — a partial unique
index that stops a member holding two copies of one title, a `CHECK` that a
return cannot precede a borrow, a `SELECT ... FOR UPDATE` that decides which of
two simultaneous borrowers gets the last copy. A mocked repository would report
success for every one of those, and the tests would pass while the application
was broken.

The cost is speed: the full run takes about 90 seconds against a managed
database. For a suite that runs on demand rather than on every keystroke, that
is a trade worth making.

| | |
| --- | --- |
| Runner | Jest 30 |
| HTTP | Supertest 7, against the Express app directly — no port is opened |
| Database | A separate PostgreSQL database, rebuilt per run |
| Command | `npm test` · `npm run test:coverage` |
| Configuration | [`jest.config.js`](../jest.config.js) |

## Test environment

### Isolation

`TEST_DATABASE_URL` must point at a different database from `DATABASE_URL`.
[`tests/setup/use-test-database.js`](../tests/setup/use-test-database.js) runs
before any application module loads and refuses the run unless all three hold:

1. `TEST_DATABASE_URL` is set;
2. it is not the same as `DATABASE_URL`;
3. its database name ends in `test`.

Three blunt checks for one reason: the suite truncates every table, and the
cost of getting this wrong is the development data.

### Lifecycle

| Stage | What happens |
| --- | --- |
| Once per run (`globalSetup`) | `db/drop.sql` then `db/schema.sql` — the schema under test is the one the application ships, not a copy maintained for tests |
| Before each test (`beforeEach`) | `TRUNCATE audit_log, loans, books, categories, users RESTART IDENTITY CASCADE` |
| After all (`afterAll`) | The connection pool is closed, so the run exits cleanly |

Every test therefore starts from an empty library and creates exactly the rows
it needs. No test depends on another, and `maxWorkers: 1` keeps them from
colliding on one database.

Two settings are changed for speed, and nothing else: bcrypt drops to cost 4
(from 12), and the rate limits are raised so that hundreds of requests do not
trip them. Both are restored to the real values for the tests that check those
mechanisms specifically.

### Fixtures

[`tests/helpers/fixtures.js`](../tests/helpers/fixtures.js) builds rows
directly: `createMember`, `createLibrarian`, `createCategory`, `createBook`,
`createLoan`, `createOverdueLoan`. [`tests/helpers/api.js`](../tests/helpers/api.js)
signs a user in and returns both credentials the API issues — the cookie and
the bearer token — so a test can exercise either.

## Coverage

165 tests across seven suites. All pass.

| Suite | Tests | Area |
| --- | --- | --- |
| [`health.test.js`](../tests/health.test.js) | 3 | The probe; proof the harness is on the test database |
| [`auth.test.js`](../tests/auth.test.js) | 25 | Registration, sign-in, token handling, session endpoints |
| [`books.test.js`](../tests/books.test.js) | 40 | Catalogue search and management |
| [`categories.test.js`](../tests/categories.test.js) | 20 | Sections and the delete guard |
| [`loans.test.js`](../tests/loans.test.js) | 30 | Borrowing, returning, fines, authorisation |
| [`security.test.js`](../tests/security.test.js) | 18 | Headers, CORS, body limits, rate limiting, injection |

Statement coverage of `src/` is 89.9%; lines 90.9%; functions 89.4%; branches
69.7%. The uncovered remainder is mostly error paths that need the database
itself to fail — the connection-error translator, the `503` branch of the
health check — which an integration suite cannot reach without breaking the
database on purpose.

| Layer | Statements |
| --- | --- |
| Validators | 100% |
| Routes | 97% |
| Middleware | 94% |
| Repositories | 92% |
| Controllers | 89% |
| Services | 100% |

## What each suite checks

### Authentication (25)

Registration stores a bcrypt hash and never returns a password field in any
form; a `role` in the request body is ignored rather than honoured; a duplicate
email is `409` whatever its case; six validation cases are rejected with `422`
and create nothing.

Sign-in sets an `HttpOnly`, `SameSite=Lax` cookie; the email is matched
case-insensitively; **a wrong password, an unknown account and a deactivated
account produce identical responses**, which is the test that the endpoint
cannot be used to discover which addresses are registered.

`/auth/me` is tested with a cookie, with a bearer token, with no credential
(`401`), with a malformed token (`401`), with a token signed by a different
secret (`401`), and with a valid token for an account that has since been
deactivated (`401` — the user is re-read on every request, so revocation is
immediate).

### Catalogue (38 + 20)

Search across title, author and ISBN; the category and availability filters;
pagination arithmetic; and that an empty result is `200` with an empty array
rather than `404`.

Authorisation is tested from both directions: a member is refused catalogue
writes by cookie **and** by bearer token, and the database is checked afterwards
to confirm nothing was written.

Copy counts: `availableCopies` in a request body is `422`, not ignored;
changing `totalCopies` moves availability by the same amount rather than
resetting it; reducing it below the number on loan is `409`; zero is accepted,
because a withdrawn title keeps its record.

Deletion: refused for a title with copies out, refused for a title with
returned-loan history, allowed for one that never circulated. The same three
shapes for sections — refused while books are filed under it, with the count in
the message, and allowed once they have been moved.

### Loans (30)

The lending rules, each separately: the same title twice, no copies free, the
five-loan limit, and the overdue block. Fines at the daily rate, counted in
whole days, and the cap. Returning: the copy goes back exactly once, a second
return is `409`, another member's loan is `403`, and a librarian may return
anyone's.

Authorisation per record: `/api/loans/my` shows only the caller's loans;
`/api/loans/:id` gives a member `403` on someone else's; `/api/loans` is
librarian-only.

### Members and administration (26)

The register, and the actions that change an account. Most of it is about who
may call these endpoints: a member reading `GET /api/users` would be reading
the whole register with everybody's email address, so that is tested as a 403
rather than assumed.

The rest covers what the API refuses. A librarian cannot suspend or demote
their own account, and the last active librarian cannot be suspended by
anyone. A suspension is tested for when it bites, not just that the column
changed: the member is signed in and working, is suspended by another
session, and their next request fails with 401 on a token that is still
valid — the point being that authorisation is re-read rather than trusted.

Desk checkout is tested in the loans suite, where the rest of the borrowing
rules are: that a librarian may issue to a named member, that the audit entry
records the librarian and not the borrower, that issuing to a member of staff
or to a suspended account is refused, that omitting the member is a 422 rather
than a quiet loan on the librarian's own ticket, and that a refusal a
librarian reads names the member instead of saying "you".

### Security (21)

CSP contents, `X-Content-Type-Options`, `Referrer-Policy`, the absence of
`X-Powered-By`, and that the policy reaches the static pages and not only the
API. The CORS allow-list accepts a listed origin with credentials, refuses an
unlisted one with `403`, and never answers `*`. A 200 kB body is `413`;
malformed JSON is `400`, not `500`. Both rate limiters are exercised with small
limits on an isolated app, including that a **successful** sign-in does not
count towards the auth limit.

Three of these guard a duplication rather than a behaviour. Static files are
served by the hosting platform straight from the edge, so they never reach
Express and `helmet` never runs on them; the same headers are therefore
restated in `vercel.json`. These tests read that file and compare it against
what the application itself sends — the CSP directive by directive, the other
five headers value by value, and the path pattern, which must exclude `/api`
so no header is sent twice. Changing one copy and not the other fails the
suite. They exist because the first Vercel deploy served every page with no
security headers at all, and nothing in the suite noticed.

## Tests that pin down a specific decision

These are the ones worth reading, because each exists to catch a particular
way the application could be wrong.

### Two members, one copy

```js
const responses = await Promise.all([
  first.as(api().post('/api/loans').send({ bookId: book.id })),
  second.as(api().post('/api/loans').send({ bookId: book.id })),
]);
expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
```

Afterwards: `available_copies = 0` and exactly one loan row. Remove the
`SELECT ... FOR UPDATE` from the borrow transaction and this is the test that
fails — both requests would read "1 copy free", both would decrement, and the
library would have lent a book it does not have.

### A percent sign in the search box

`GET /api/books?q=%` returns nothing. If the term reached the `LIKE` pattern
unescaped, `%` would match everything and the whole catalogue would come back.

### An unknown sort column

`GET /api/books?sort=title; DROP TABLE books` is `422`, and the test then
confirms the `books` table still exists. A sort column cannot be a bound
parameter — SQL allows parameters for values, not identifiers — so this is the
one place the "bind everything" rule cannot apply, and the allow-list is what
stands in for it.

### `userId` in a borrow request

Refused with `422` rather than ignored. Accepting it would let any member
create a loan in another member's name; ignoring it would mean a request that
silently did something other than what it said.

### Cover URLs

`javascript:`, `data:`, a protocol-relative `//host/x.jpg`, `ftp:` and a bare
word are each `422`; a site path and an `https://` URL are accepted. Without
this the field would be a way to inject something executable into a page.

## A defect found by the suite

The first run of the return tests failed with:

```
new row for relation "loans" violates check constraint "loans_return_after_borrow"
```

`returned_at` was being stamped from the Node process, while `borrowed_at` came
from the database's own clock with `now()`. The development machine runs about
1.2 seconds behind the Neon server, so a book returned immediately after being
borrowed was recorded as coming back **before** it went out, and the constraint
correctly refused it. The user would have seen a `500` on an ordinary return.

The fix: read `now()` inside the return transaction, so both ends of a loan are
measured by one clock.

This is the case for integration testing in one example. Five rounds of manual
clicking through the interface had never produced it, because a human cannot
borrow and return a book within one second. The constraint caught it, and only
because the test ran against a real database with a real clock skew.

## Manual testing

Automated tests cover the API. The frontend was tested by hand, in a browser,
against the real database, at each step of development:

| Area | Checked |
| --- | --- |
| Responsive layout | 320 px, 768 px, 1280 px |
| Keyboard | Full traversal of every page; visible focus; skip link |
| Contrast | Every text/background pair measured against WCAG AA |
| Debounced search | Six keystrokes produce exactly one `/api/books` request |
| Fine accrual | A loan backdated 20 days showed "6 days overdue", `$1.50`, and the return recorded the same figure |
| Error states | Offline, 500, empty results, validation failures |
| Session | Expiry, sign-out, navigating to a librarian page as a member |

An in-page audit script was written and run temporarily across all eight pages;
it found three defects that five rounds of visual checking had missed. It was
removed before committing.

### The regression pass after the visual redesign

The interface was redesigned after the API was finished. Because no automated
test exercises the frontend, the whole application was worked through by hand
afterwards, against a **separate copy of the database** built from
`TEST_DATABASE_URL` — so that creating, editing, deleting, borrowing and
returning could be done freely without touching live data.

| Flow | Result |
| --- | --- |
| Register: weak password, mismatched repeat, address already registered, success | Each refused with the right message; success signs the member in |
| Sign in: wrong password, correct password, sign out | Wrong password answers without revealing whether the address exists, clears the field and refocuses it |
| Member opens a librarian page | Redirected to sign in, then shown the styled "not permitted" page; the Staff link is absent from the navigation |
| Catalogue: search, section filter, sort, availability toggle, no-results | All correct; the empty state names the filters to change |
| Borrow, then return | Copy counts, badges and the dialog all updated without a reload; the history table records the return |
| Librarian: add, edit and delete a title | Validation shown per field; counts reconciled after an edit |
| Delete refusals: on loan, and with borrowing history | Both refused, each naming its reason |
| Sections: add, delete empty, delete while books are filed under it | The last refused, with the number of books in the message |
| Overdue loan: backdated six days | Row tinted and badged, `$1.50` shown, and the same figure recorded on return |
| Phone width (375 px) | Every page; the staff tables scroll sideways rather than squeezing |
| Keyboard | Skip link, focus ring, Escape closes a dialog, focus returns to the control that opened it |
| Browser console | No JavaScript errors; only the HTTP statuses of the refusals above |

Three defects were found and fixed in that pass, all of them in the frontend:

1. **Focus was lost when a dialog closed.** Bootstrap only returns focus to the
   control that opened a dialog when the dialog was opened by its
   `data-bs-toggle` attribute; every dialog here is opened from script, so
   pressing Escape left focus on `<body>` and a keyboard user was returned to
   the top of the document. Fixed in
   [`public/js/dialog.js`](../public/js/dialog.js), and the most serious of the
   three: it is a WCAG 2.4.3 failure, not a cosmetic one.
2. **A table column header was collapsing.** The actions column's heading
   carried `visually-hidden` on the `<th>` itself, which takes the cell out of
   the layout, so the header row stopped short of the last column. The class
   now sits on a span inside the cell: the column keeps its header for a
   screen reader and its width on screen.
3. **Secondary text was inheriting bold** from the `<th>` it sat in, so section
   descriptions and publication years were as heavy as the names above them.

A fourth was found by measurement rather than by eye: the input placeholder
colour measured **2.56:1** against white. Every field carries a visible label,
so a placeholder is supplementary rather than content, but it was darkened to
**4.76:1** anyway.

### The pass against the deployed site

Everything above was exercised against a local server and a copy of the
database. A deployment can still differ from a development machine, so the
live Vercel instance was worked through separately, partly through the
interface and partly with `curl` against the API, on the demonstration
accounts. The database was snapshotted beforehand and restored afterwards:
every loan, copy count, section and user was compared against the snapshot
and matched.

Two things were checked there that no test in this suite can reach:

| Checked on the deployed site | Result |
| --- | --- |
| The authentication cookie's production flags | `HttpOnly; Secure; SameSite=Lax; Max-Age=7200`. The suite runs with `NODE_ENV=test`, where `Secure` is deliberately off, so this is the only place the production flags are observable. |
| Security headers on edge-served pages | Present and each sent once, confirming the `vercel.json` rules behave as the drift tests assume. |

The rest confirmed on the live instance: sign-in and its two failure paths
(a wrong password and an unknown address return byte-identical 401s); borrow
and the copy counts updating without a reload; adding, editing and deleting a
title; section create, duplicate-name refusal, delete-when-empty and
delete-when-occupied refusal; both title-delete refusals (on loan, and has
history); a member refused a staff endpoint with 403 and an anonymous request
with 401; an overdue loan showing six days and $1.50 accruing, that fine being
charged on return, and a second return refused with 409.

Two responses were initially read as faults and were not. `GET /api/loans`
as a member returns 403, and `/api/loans/my` is the member's own list; and the
loan filter matches a member's name, their email and the book's title, but not
the author, so searching the desk for "orwell" correctly finds nothing.

#### A defect this pass found

The headline **"titles catalogued"** figure went stale. `loadBooks()` sets it
only from an unfiltered listing, so that the number never quietly becomes
"titles matching this search" — a deliberate and correct rule. The consequence
was not: searching for a title and deleting it left the figure one too high,
with nothing on the page to say so. It was caught by comparing the tile
against the API's own total, which read thirteen while the tile read fourteen.

The count is now fetched on its own after a title is added or removed while a
filter is in force. It was reproduced and the fix confirmed against the test
database before being deployed.

This is the second defect that only a running system revealed, after the
dialog focus bug, and both are in the layer with no automated tests — see
gap 1 below.

## Known gaps

Stated plainly, because a test plan that claims everything is covered is not
credible:

1. **No automated frontend tests.** No Playwright or Cypress; the browser
   behaviour is verified by hand. This is the largest gap. The JavaScript
   modules are small and mostly rendering, but a regression in them would not
   be caught by `npm test`.
2. **Branch coverage is 70%**, well below statement coverage. Many unexercised
   branches are defensive — null guards, fallbacks for conditions the
   application makes impossible.
3. **No load or performance testing.** The application has never been measured
   under concurrent users beyond the two-request concurrency test.
4. **The 503 health branch is untested**, because it requires an unreachable
   database mid-run.
5. **No CI pipeline.** The suite runs locally on demand. A GitHub Actions
   workflow running it on every push would be the obvious next step, and would
   need a database available to the runner.
6. **The redesign itself is unverified by any automated test.** The regression
   pass above was done by hand. Three of the four defects it found were in
   markup and CSS that no test in this suite can see, which is the clearest
   argument in this project for adding browser-level tests. The stale
   headline count found on the deployed site is a fifth, and it was a logic
   error in a module rather than a styling slip, so it would have been within
   reach of a browser-level test had one existed.

## Reproducing

```bash
npm test                  # the whole suite
npm test -- tests/loans.test.js
npm test -- -t "last copy"   # a single test by name
npm run test:coverage
```
