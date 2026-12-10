# Library Management System

Full-stack web application for managing a small library: a book catalogue, member
accounts, borrowing and returning of books, overdue fines and a librarian dashboard.

Coursework artefact for **UDE5007CM Web Development** (Coventry University Group).

**Live application: <https://rep-for-ude-5007-cm.vercel.app>**

Hosted on Vercel, with PostgreSQL on Neon. The application runs as a
serverless function rather than as a long-lived process, so a request arriving
after a quiet spell waits a second or two while an instance starts; everything
after that is immediate. See [Deployment](#deployment) for what that model
changes, including one place where it makes a defence weaker.

## Status

Feature-complete and deployed. The repository was built up incrementally; see the
commit history for how the system evolved.

| Area | State |
| --- | --- |
| Express server and project structure | in place |
| PostgreSQL schema and data access | in place |
| Authentication and authorisation | in place |
| REST API (books, categories, loans) | in place |
| Responsive Bootstrap frontend | all pages in place, WCAG AA colour contrast |
| Security headers, CORS and rate limiting | in place |
| Automated tests | 165 Jest and Supertest tests, ~90% statement coverage of `src/` |
| Cloud deployment | Live at [rep-for-ude-5007-cm.vercel.app](https://rep-for-ude-5007-cm.vercel.app) |

## Documentation

| Document | What it covers |
| --- | --- |
| [`docs/running-on-a-new-pc.md`](docs/running-on-a-new-pc.md) | **Start here on a machine that has never run this.** Step by step from nothing installed to a working application |
| [`docs/installation.md`](docs/installation.md) | The fuller installation reference, including deployment and troubleshooting |
| [`docs/user-guide.md`](docs/user-guide.md) | Using the application, for members and for librarians |
| [`docs/api.md`](docs/api.md) | Complete REST API reference |
| [`docs/er-diagram.md`](docs/er-diagram.md) | The database schema, the diagram, and why it is shaped that way |
| [`docs/test-plan.md`](docs/test-plan.md) | Testing approach, coverage, findings and known gaps |

This README covers the design reasoning; the documents above are the reference
material.

## Technology

- **Backend:** Node.js with Express, REST API
- **Database:** PostgreSQL (parameterised SQL via `pg`)
- **Frontend:** HTML, Bootstrap 5, vanilla JavaScript
- **Testing:** Jest with Supertest, run against a real PostgreSQL database
- **Hosting:** Vercel (serverless functions + static edge), PostgreSQL on Neon

## Running locally

Requirements: Node.js 20 or newer and a PostgreSQL 14+ database. Either a local
instance or a free managed one (Neon, Render, Supabase) works; put its connection
string in `DATABASE_URL` and set `PGSSL=true` for a managed instance.

```bash
git clone https://github.com/dilmurod-tolipov/rep_for_UDE5007CM.git
cd rep_for_UDE5007CM
npm install
cp .env.example .env    # then edit the values
npm run db:setup        # create the tables and load sample data
npm run dev
```

The server starts on <http://localhost:3000>. A health check is available at
<http://localhost:3000/api/health>; it returns `200` with `"database": "connected"`
only when PostgreSQL can be queried, and `503` otherwise.

## Database

The application targets PostgreSQL 14 or newer and is developed against a managed
[Neon](https://neon.tech) PostgreSQL 18 instance in the `eu-central-1` region. The
connection is made over TLS with the server certificate verified, which is why
`PGSSL=true` and `sslmode=require` appear in the environment for any hosted database.

Five related tables. All access goes through parameterised SQL
(`$1`, `$2`, ...) in [`src/db/index.js`](src/db/index.js), so values are bound by the
driver and never interpolated into a statement.

| Table | Purpose | Key relationships |
| --- | --- | --- |
| `users` | Members and librarians | referenced by `loans`, `audit_log` |
| `categories` | Catalogue sections | referenced by `books` |
| `books` | Catalogue items with copy counts | `category_id` → `categories` |
| `loans` | Borrow/return records and fines | `user_id` → `users`, `book_id` → `books` |
| `audit_log` | Trail of privileged actions | `user_id` → `users` |

Integrity is enforced in the schema rather than only in application code: a book's
`available_copies` can never exceed `total_copies`, a loan's due date must follow its
borrow date, and a partial unique index stops one member holding two copies of the
same title at once.

Database commands:

```bash
npm run db:migrate      # apply db/schema.sql (idempotent, safe to re-run)
npm run db:seed         # load db/seed.sql sample categories and books
npm run db:seed:users   # create the demo librarian and member accounts
npm run db:setup        # migrate, then seed both
npm run db:reset        # DROP every table, then re-apply the schema (development only)
```

## Accounts and security

Passwords are hashed with **bcrypt** at cost factor 12 and never stored or logged in
plain text. bcrypt is used instead of a plain digest such as SHA-256 because it is
deliberately slow and individually salted, so identical passwords produce different
hashes and pre-computed tables are useless. The cost factor is stored inside each
hash, so it can be raised later without invalidating existing accounts.

Self-registration always creates a `member`. The `role` column is set by the server
and is never read from the request body, so a client cannot grant itself librarian
rights by adding a field to the JSON it posts. A librarian can promote an existing
member from the desk, which is recorded in the activity trail; two refusals keep
that from locking the library, below.

### The two roles do different jobs

A member borrows. A librarian runs the library and does not borrow at all: the
desk issues books to members, and `POST /api/loans` refuses a loan whose borrower
is a member of staff. The two sides of the application are separated accordingly.

| | Member | Librarian |
| --- | --- | --- |
| Catalogue | search, read, borrow | search, read, **issue to a member** |
| My loans | their own | no page: staff hold no ticket |
| Staff desk | forbidden | loans, catalogue, sections, members, activity |

`POST /api/loans` reads the borrower from the session for a member and refuses a
`userId` in the body with 422 — that is what stops anyone creating a loan in
someone else's name. For a librarian the same field is **required**: staff issue
to a named member or not at all. The refusals are worded for whoever is reading
them, so the librarian at the desk is told "Ada Lovelace has 1 overdue item"
rather than "you have 1 overdue item".

Two administrative refusals exist to stop the library being locked out of itself.
A librarian cannot suspend or demote their own account, which would end their
session mid-action; and the **last active librarian** cannot be suspended or
demoted by anyone, because the result would be a library no member of staff can
administer. Both are enforced in the controller, not the interface, so an API
client meets them too.

Nothing deletes an account. Suspension sets `is_active` to false, which the
authentication middleware already checks on **every** request rather than
trusting the token — so a suspended member loses access on their next call, not
whenever their token happens to expire. Their borrowing history is kept, which a
library has to do, and the account can be restored.

### Frontend

Served as static files by the same Express process, so the browser treats API calls
as same-origin and no CORS exchange takes place.

```
public/
  index.html        landing page
  catalogue.html    search, filter and browse the collection
  my-loans.html     a member's own loans, returns and history
  staff.html        the librarian's desk: loans, catalogue and sections
  login.html        sign in
  register.html     join the library
  404.html          styled not-found page, served with a real 404 status
  forbidden.html    shown when a member opens a staff-only page
  css/styles.css    design tokens and the few components Bootstrap lacks
  js/api.js         one fetch wrapper: query strings, JSON, typed ApiError
  js/session.js     who is signed in, and what the page shows because of it
  js/layout.js      navigation state, alerts, skeletons, busy buttons
  js/forms.js       validation, field errors, password helpers, safe redirects
  js/home.js        landing page figures
  js/catalogue.js   catalogue search, filters, pagination, details and borrowing
  js/my-loans.js    a member's loans, returns, fines and history
  js/staff.js       librarian desk: loan list, book CRUD, section management
  js/login.js       sign-in page
  js/register.js    registration page
  js/dialog.js      returns keyboard focus to whatever opened a dialog
  fonts/            Inter, self-hosted, one variable file
  img/covers/       the catalogue's cover images, one per ISBN
  media/            the landing page's intro video and its poster frame
```

**Bootstrap is served from the installed package**, not a CDN: `/vendor/bootstrap`
maps to `node_modules/bootstrap/dist`. The application therefore depends on no
third-party origin at runtime, the CSP keeps `script-src` and `style-src` at `'self'`,
the pages work offline in development, and a CDN outage or a tampered CDN file cannot
affect the deployed site.

**The session is read from the server, never from the cookie.** The authentication
cookie is httpOnly, so page scripts cannot read it — which is exactly why it resists
script injection. On load each page calls `GET /api/auth/session`, a public endpoint
that answers `200` with `{ user: null }` for a visitor. The strict `GET /api/auth/me`
remains for API clients; using it for the page probe would make `401` the normal
response to an ordinary signed-out visit and fill consoles and server logs with errors
that are not errors.

Elements declare their audience in markup — `data-auth="guest"`, `"user"`, `"member"`,
`"librarian"` — and start hidden, so the correct version is revealed once rather than
flashing the wrong one while the session loads.

#### Sign in and registration

Client-side validation in `js/forms.js` restates the server's rules so the person
filling the form gets an answer without a round trip. It is a convenience, not a
control: every rule is enforced again in `src/validators/`, because anything can post
straight to the API. When the server does reject a request with `422`, its `details`
array is applied back onto the form, so each message appears beside the field it
belongs to rather than as one lump at the top.

The registration page shows the password rules as a live checklist, and the first
invalid field receives focus on a failed submission, so a keyboard or screen-reader
user is taken straight to the problem. A successful registration signs the new member
in immediately with the credentials just typed, rather than asking for them twice.

`safeRedirect()` guards the `?next=` parameter both pages accept. Only a path on this
site is honoured: anything else — an absolute URL, a protocol-relative `//host` — falls
back to the catalogue. Without that check, a crafted link such as
`/login.html?next=https://example.com` would hand a freshly signed-in member to someone
else's page, which is the open redirect that makes a phishing page look like part of the
real site.

A `401` from the sign-in form is reported with the server's own deliberately vague
wording — "Email address or password is incorrect" — because saying which one was wrong
would also tell an attacker which addresses are registered.

#### Catalogue

The filter controls are the page's only state, and they live in the query
string rather than in a variable: `/catalogue.html?q=martin&categoryId=1&page=2`
is a complete description of what is on screen. A search can therefore be
bookmarked or sent to someone, paging back works with the browser's own back
button, and reloading does not throw the results away. Changing a filter
replaces the history entry — stepping back through every keystroke would be
tedious — while turning a page pushes one.

Typing is debounced by 300 ms, so a six-letter search costs one request rather
than six. More importantly, each request **aborts the one before it**. Without
that, a slow response for `har` can arrive after the quick one for `harry` and
overwrite the right answer with the wrong one; aborting removes the race
instead of trying to detect it afterwards. An `AbortError` is the page
superseding itself, so it is swallowed rather than reported.

Changing any filter resets the page number to 1: page 4 of the old result set
describes nothing in the new one, and is usually past the end of it.

**The covers are part of the project, not a request to someone else's server.**
They live in `public/img/covers`, one JPEG per ISBN, scaled to 400px wide and
served by this application — so the catalogue renders identically on a laptop
with no internet connection, and a marker running the project offline sees the
same thing as a visitor to the deployed site. This matches how Bootstrap is
handled, and for the same reason: the application depends on no third-party
origin at runtime. The images themselves came from the Open Library cover API,
which remains allowed in the CSP because a librarian may still paste one of its
URLs for a title whose cover is not held locally.

Covers are drawn into a fixed 2:3 box, carry their intrinsic `width` and
`height` in markup, and are decoded asynchronously, so a card is the same
height before and after its image arrives and the grid never reflows as
pictures load. A title with no cover on file — and one whose image fails to
load, which the `error` handler catches — falls back to its initial letter,
marked `aria-hidden` and with the image's `alt` left empty, because the title
is already written beside it and a screen reader should not announce it
twice. Each "Details" button
carries an `aria-label` naming its book, so listing the buttons on the page
does not produce "Details" twelve times over.

An empty result is a successful answer, not an error, and says which it is:
"No titles match those filters" when something is filtered, "The catalogue is
empty" when nothing is.

#### Borrowing and returning

Borrowing lives in the catalogue's details dialog rather than on each card.
The member sees the copy count and the loan terms in front of them as they
commit, and the grid stays a list of twelve books instead of twelve buttons
that each change the library's state.

Every rule behind a loan — the five-title limit, the block while something is
overdue, one copy per member per title, and the last copy going to whoever
asked first — is enforced by the server inside a single transaction. The page
does not try to anticipate any of it: it sends the request and reports what
came back. **A `409` here is a normal answer, not a failure**, so it is shown
as a warning carrying the server's own explanation rather than as an error.
The alternative — reimplementing the rules in the browser to decide in advance
whether the button should work — would mean two copies of the policy that
drift apart, and the member would be shown the one that is wrong.

`my-loans.html` asks for its two lists separately, because they answer
different questions. What is out is a short list to act on, each entry
carrying its own return button and sorted by due date, so the most pressing
item is first regardless of when it was borrowed. What has been returned is a
record, so it is a paginated table with the fine charged against each row.

No money and no dates are calculated in the browser. The server sends fines
already worked out in cents, the loan period it applied, and the fine it
recorded on return; the page formats and reads them out. A return refreshes
the whole page rather than patching the list, because one return changes both
lists and every figure in the summary at once.

#### The staff desk

`staff.html` puts three jobs on one page, as three tabs: every loan on the
system, the catalogue, and the sections titles are filed under. They belong
together because they are one job in practice — a librarian taking a book back
also wants to see whether that title needs more copies, and nothing can be
catalogued without a section to file it under. Separate pages would mean three
round trips for one piece of desk work, and the four figures above the tabs
would have to be fetched three times.

Those figures cost no extra request. The loan summary arrives alongside the
loan list, and the catalogue total alongside the books, so the page reads them
off responses it needs anyway. The titles figure is only updated from an
*unfiltered* listing: a headline that quietly became "titles matching this
search" would be worse than no headline at all.

**The page is guarded twice, and only one of the guards is real.**
`requireUser({ role: 'librarian' })` sends a member to `forbidden.html` before
anything loads, which is a courtesy — a static file cannot keep a secret. The
authorisation that counts is server-side: every write here is behind
`requireAuth` plus `requireRole('librarian')`, so a member calling
`POST /api/books` directly is refused with `403` whatever the browser has
decided to display. Both halves were tested: the member is redirected, *and*
the member's direct `POST /api/books` and `GET /api/loans` are refused.

Nothing on this page second-guesses a rule. Whether a title can be deleted
(never borrowed), whether a section can be removed (no books filed under it),
and how far a copy count may be reduced (not below the copies members are
holding) are all decisions the API makes, and each refusal arrives as a `409`
carrying its own explanation. The page shows that wording as a warning rather
than pre-empting it with a guess that could disagree. The one place the browser
repeats an API rule is the shape of an ISBN, purely so a typo is caught without
a round trip; the server still decides.

One habit worth naming: the copy count on an edit says what the floor is —
*"1 copy is on loan, so the total cannot go below 1"* — before the librarian
types a number the server would refuse. Stating a constraint is not the same
as enforcing it in the browser.

Two details that keep the pages honest: text from the API is written with
`textContent` and never `innerHTML`, so a book title or member name cannot inject
markup; and money is formatted from the cents the API sends, so the browser never does
currency arithmetic.

#### Accessibility

The frontend was audited page by page with a script run inside the browser,
which is what turned up the three problems below. All three are fixed, and
every page now reports clean.

**Colour contrast.** Two greys failed WCAG AA for body text against the paper
background: the library's own muted tone at 4.14:1, and Bootstrap's
`.text-secondary` at 4.30:1, where 4.5:1 is required. Between them they covered
table headings, stat labels, form hints and most secondary prose on the site —
the kind of text that is easy to skip over in a visual check precisely because
it is meant to recede. The muted tone was darkened to `#5d6b63`, which measures
5.14:1 on the page background and 5.60:1 on a card, and Bootstrap's utility was
pointed at the same value. `.btn-outline-secondary` needed its own fix: it
carries hard-coded colour variables rather than reading the shared one, so it
kept the old grey after the rest of the site was corrected.

**The skip link did not skip.** Activating it moved the page but left focus on
`<body>`, so the next Tab went back to the top of the navigation — the exact
problem the link exists to solve, and invisible unless you test it with a
keyboard. `<main>` now carries `tabindex="-1"` so it can take focus, and the
next Tab lands on the first control inside the main content.

**Loading placeholders were being read aloud.** The shimmering skeleton blocks
carried the text "Loading", so a screen reader announced it once per block
while a list loaded. They are now `aria-hidden`, and `aria-busy` on the
container — which was already there — does the announcing.

Beyond the audit: every section landmark has an accessible name or is not a
landmark at all; buttons generated from data carry `aria-label`s naming their
subject, so a page of twelve books does not present twelve buttons called
"Details"; result counts and alerts sit in `aria-live` regions; overdue rows
are marked by a tint, a red edge **and** a text badge, so the state never rests
on colour alone; and the focus ring is drawn with `:focus-visible` at 3px in
the accent colour on every interactive element, not only where Bootstrap
happens to provide one. Every page was checked at 375px for horizontal
overflow, and none has any.

#### The intro video

`public/media/library-intro.mp4` is a 28-second silent screencast of this
application — the home page, the catalogue, a title's details, a member's
loans, and the two staff views — assembled with `ffmpeg` from screenshots of
the running system against the real database. It is 1280×720, about 590 kB,
and served from this origin like everything else.

The `<video>` element is deliberately plain: `controls`, `muted`,
`playsinline`, a `poster` frame, and `preload="metadata"`. **It does not
autoplay.** A video that starts by itself spends a reader's data without
asking and pulls a screen reader's attention away from the page; the reader
presses play when they want it. `width`, `height` and a CSS `aspect-ratio`
reserve its space before the file is touched, so nothing below it jumps.

There is no `<track>` element, which is a deliberate choice rather than an
omission. The video is silent, and every scene label is already burnt into the
picture, so a captions track would do nothing but draw the same words over the
top of themselves. What WCAG actually asks for in this case is a text
alternative, so the six scenes are listed in prose beside the video, in a panel
the `<video>` points at with `aria-describedby`. Nothing the video shows is
available only to someone who can watch it.

### Server-level protections

| Measure | Implementation | What it stops |
| --- | --- | --- |
| Security headers | `helmet` with an application-specific CSP | `script-src` and `style-src` are `'self'` only, with Open Library listed for cover images; an injected script pointing anywhere else is refused by the browser. Also `nosniff`, `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'none'`, `object-src 'none'`, `Referrer-Policy: same-origin`. `style-src-attr` allows inline style *attributes*, because Bootstrap's JavaScript positions dropdowns and modals by writing to them; `style-src` itself stays strict, and `script-src` — what an injected payload actually needs — is untouched |
| HSTS | `Strict-Transport-Security`, two years, production only | Downgrade to plain HTTP after the first visit. Not sent in development, where there is no TLS |
| CORS | explicit origin allow-list, `credentials: true` | Any site making authenticated cross-origin calls. `credentials: true` is incompatible with `*`, which is the point: the origin is echoed only when it is on the list, otherwise the request is refused with 403 |
| Rate limiting | `express-rate-limit`, two tiers per IP | Brute-force password guessing (10 failed sign-ins per 15 minutes) and general flooding (300 requests per 15 minutes). Successful sign-ins are not counted, and the limiter runs *before* body parsing so a rejected request never costs a bcrypt hash |
| Body size limit | `express.json({ limit: '100kb' })` | Memory exhaustion from a huge payload; oversized bodies answer `413` |
| Framework disclosure | `x-powered-by` disabled | Free reconnaissance about the stack |
| SQL injection | bound parameters everywhere (see Database) | Injection through any user-supplied value |
| Password storage | bcrypt, cost 12 | Useful plaintext recovery from a stolen database |

Known trade-off: the sign-in limiter keys on IP address, so several people behind
one shared address share a failure budget and could be locked out for the window by
someone else's wrong passwords. The alternative, keying on the submitted email,
lets an attacker sidestep the limit by rotating addresses. For a library system the
IP-based limit is the safer default; a production deployment would combine both and
add a per-account lockout with an email notification.

### Sessions over a stateless protocol

HTTP carries nothing that links two requests from the same person, so the identity
has to travel with every request. This application uses a **signed JSON Web Token**
(HS256) rather than server-side sessions, which keeps the API free of shared session
storage and able to run on more than one instance.

The token is *signed, not encrypted*: anyone holding it can read the payload, so it
carries only the user id, the role and the standard timing claims. Integrity is the
guarantee — altering a single byte invalidates the signature. The permitted algorithm
is pinned on verification, which defeats the `"alg": "none"` substitution attack, and
the issuer and audience are checked so a token minted for something else is refused.

Two transports are accepted for the same token:

| Transport | Used by | Why |
| --- | --- | --- |
| `lms_token` cookie — `HttpOnly; SameSite=Lax; Secure` in production | the browser frontend | JavaScript cannot read an httpOnly cookie, so an injected script cannot steal the token, unlike `localStorage`. `SameSite=Lax` stops it riding along with cross-site form posts, which blocks CSRF on state-changing requests |
| `Authorization: Bearer <token>` | Postman and other API clients | what the protocol section of the report demonstrates, and what a non-browser client needs |

Because a JWT cannot be revoked without reintroducing server-side state, two things
limit the damage from a leaked token: the lifetime is short (`JWT_EXPIRES_IN`, two
hours by default), and the user record is re-read from the database on every request,
so deactivating an account or changing a role takes effect immediately rather than
whenever the token happens to expire. Signing out therefore means discarding the
credential: the cookie is cleared and a bearer client stops sending it.

Login answers a wrong password and an unregistered email with the identical message
and comparable timing — a bcrypt comparison is performed against a dummy hash when no
account matches — so the endpoint cannot be used to discover which addresses are
registered.

Every input is validated server-side with `express-validator` before a handler runs.
Browser-side validation is added later for responsiveness, but it is treated as a
convenience only: anything can post directly to the API, so the server repeats every
check.

Demo accounts created by `npm run db:seed:users` (development only; override with
`SEED_LIBRARIAN_PASSWORD` and `SEED_MEMBER_PASSWORD` on a publicly reachable database):

| Email | Password | Role |
| --- | --- | --- |
| `librarian@library.test` | `Librarian#2026` | librarian |
| `member@library.test` | `Member#2026` | member |

## API

The complete reference — every endpoint, parameter, request and response shape,
status code and error code — is in **[`docs/api.md`](docs/api.md)**. What
follows is the shape of it, and the design decisions behind it.

| Area | Endpoints |
| --- | --- |
| Health | `GET /api/health` |
| Auth | `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` · `GET /api/auth/session` |
| Catalogue | `GET /api/books` · `GET /api/books/:id` · `POST` · `PUT /api/books/:id` · `DELETE /api/books/:id` |
| Sections | `GET /api/categories` · `GET /api/categories/:id` · `POST` · `PUT /api/categories/:id` · `DELETE /api/categories/:id` |
| Loans | `POST /api/loans` · `PATCH /api/loans/:id/return` · `GET /api/loans/my` · `GET /api/loans` · `GET /api/loans/:id` |
| Members | `GET /api/users` · `GET /api/users/:id` · `PATCH /api/users/:id` |
| Activity | `GET /api/audit` |

Reading the catalogue and the sections is public — a visitor searches before
registering. Borrowing needs an account; changing the catalogue needs a
librarian. The member register and the activity trail are staff-only in full:
they are a list of real people with their email addresses, and a record of who
did what.

Errors share one shape, so the frontend can handle them uniformly, and every
failure mode has its own status rather than collapsing into a generic 500:

| Status | When |
| --- | --- |
| `400` | malformed JSON, aborted request |
| `401` / `403` | not signed in / signed in without permission |
| `404` | unknown API route or missing record |
| `409` | a conflict with current state: duplicate ISBN, copies on loan, existing history |
| `413` | request body over 100 kB |
| `415` | unsupported content encoding |
| `422` | validation failure, with a per-field `details` array |
| `429` | rate limit exceeded |
| `500` | unexpected fault; details are logged server-side only |

```json
{ "error": { "message": "...", "code": "VALIDATION_FAILED", "details": [ { "field": "email", "message": "..." } ] } }
```

### Design notes

**Sorting cannot be parameterised.** SQL allows bound parameters for values but
not for identifiers, so a column name in `ORDER BY` has to be interpolated. The
request's own text never reaches the statement: `sort` is looked up in a fixed
allow-list of five columns, and anything else fails validation first. This is the
one place where the usual "bind everything" rule cannot apply, which is exactly why
it is handled explicitly. `LIKE` metacharacters are escaped too, so searching for
`%` matches that character literally instead of returning the whole catalogue.

A page and its total come from one round trip, using `COUNT(*) OVER ()` alongside
the rows rather than a separate counting query. A search with no matches is `200`
with an empty array, not `404`: the collection exists, it simply has no matching
members. An unknown `sort` value or a `pageSize` above the cap is rejected with
`422` rather than silently ignored.

**Copy counts are derived, never submitted.** `availableCopies` is rejected with `422`
if a client sends it, rather than being ignored — a request that would not do what it
says should fail loudly. A new title starts with every copy on the shelf, and changing
`totalCopies` moves `availableCopies` by the same amount, so copies already on loan
stay accounted for: adding two copies makes two more borrowable; removing one takes it
off the shelf rather than recalling it from a reader. Reducing the total below the
number currently on loan is refused with `409`. Zero is a legitimate total — a title
withdrawn from circulation keeps its borrowing history and simply has no copies — so
the validator tests for a *missing* value rather than a falsy one.

The update runs in a transaction that locks the row with `SELECT ... FOR UPDATE`
first, because the new availability is computed from the current values — without the
lock, two librarians editing one title could interleave and lose a change.

**Deletion is deliberately restricted.** A title with copies on loan, or with any
borrowing history, cannot be deleted: removing it would erase part of members' loan
records, which `ON DELETE RESTRICT` on `loans.book_id` also enforces at database
level. The endpoint explains this and suggests setting the copy count to zero instead,
rather than surfacing a foreign-key error. The same reasoning governs sections: every
book must belong to one, so a section holding books cannot be removed, and the API
counts them and says how many stand in the way. The count and the delete run in one
transaction with the row locked, so a book cannot be filed under the section in
between.

**`coverUrl` accepts two forms and nothing else:** a path on this site, as the
shipped catalogue uses, or an absolute `http`/`https` URL. A protocol-relative
`//other.example/x.jpg`, a `data:` payload and a `javascript:` value are each refused
with `422`, so the field cannot become a way to pull in — or run — something from
elsewhere.

**Who borrows comes from the token, never the body.** A request containing `userId`
is rejected with `422` rather than ignored, because accepting it would let a member
create a loan in someone else's name. Borrowing is refused with `409` when any
lending rule fails, each with its own message: the member already holds that title,
every copy is out, the member is at the limit of five open loans, or the member has
something overdue.

**Both borrowing and returning are single transactions,** because two tables change
together: a loan row appears and the book loses an available copy. Half of that would
leave the catalogue lying about its shelves. The book row is locked with
`SELECT ... FOR UPDATE` before availability is read, which is what stops the classic
lost update — two members both seeing the last copy as free and both borrowing it.
This is tested directly: two simultaneous requests for a single-copy title produce
exactly one `201` and one `409`, leaving `available_copies = 0` with one open loan.
The partial unique index `loans_one_open_per_user_book` is the database-level
guarantee behind the "already on loan" check, for the case where one member fires two
requests at once.

**Fines are calculated in whole days and stored in cents.** Part of a day does not
count, so a book four hours late is not a day late, and the amount a member is quoted
is the amount they are charged. Cents rather than decimal currency because binary
floating point cannot represent `0.1 + 0.2` exactly, and money that is a cent out is a
bug a library would notice. The fine is written onto the loan when it closes, so the
amount charged stays on record even if policy later changes, and it is capped
(`FINE_CAP_CENTS`) so an abandoned book cannot accrue an unbounded debt. Lending rules
live in [`src/services/loan-policy.js`](src/services/loan-policy.js) rather than in a
controller: they are library policy, not request handling.

**Overdue status and accruing fines are derived at read time, not stored.** A loan
becomes overdue because the clock moved, not because anything wrote to the row, so
every loan carries `isOverdue`, `daysOverdue` and `accruingFineCents` — what would be
owed if the book came back now. Once a loan is closed, `fineCents` is what was
actually charged, `daysOverdue` is measured to the date it came back rather than to
today, and `accruingFineCents` simply mirrors the recorded fine. The accruing total
across many loans is summed in SQL using the same per-day rate and cap as
`loan-policy.js`, rather than fetching every overdue loan to add up a number in
JavaScript — the numbers come from one place, and the test suite asserts that both
expressions agree.

**Authorisation is per role and, for loans, per record.** `requireAuth` rejects a
request without a valid token; `requireRole('librarian')` rejects a signed-in user
whose role is not permitted. The two failures are kept distinct on purpose — `401`
tells the frontend to send the visitor to the login page, `403` tells it to show a
"not allowed" message to someone already signed in. `/api/loans/my` takes the member
id from the token and never from a parameter, so one member cannot read another's
history by editing a URL, and `/api/loans/:id` enforces the same rule per record.

Every create, update and delete writes an entry to `audit_log` with the acting
user, the entity and a small JSON summary. Audit failures are logged but never abort
the action they describe.

## Testing

```bash
npm test             # the whole suite
npm run test:watch   # re-run on change
npm run test:coverage
```

The suite is an integration suite by design. Requests go through the real Express
application with Supertest, and the queries they make reach a real PostgreSQL
database: no mock stands in for the schema. That matters for an application whose
correctness lives largely in its constraints — a partial unique index, a `CHECK`
that a return cannot precede a borrow, `SELECT ... FOR UPDATE` against two members
reaching for the last copy at once. A mocked repository would report success for
all of them.

### Isolation

`TEST_DATABASE_URL` must point at a **different** database from `DATABASE_URL`;
the development data is never touched. Three guards enforce this before a single
test runs: the variable must be set, it must not equal `DATABASE_URL`, and its
database name must end in `test`. Any of them failing aborts the run with an
explanation rather than a surprise.

From there the harness:

1. drops and rebuilds the schema once, from the same `db/schema.sql` the
   application ships;
2. truncates every table before each test, so a test's starting point is an empty
   library and the order tests run in cannot matter;
3. lowers the bcrypt cost to 4 and raises the rate limits, so the suite spends its
   time on assertions rather than on key derivation.

### What is covered

| Suite | Tests | Ground it covers |
| --- | --- | --- |
| `health.test.js` | 3 | The probe, and proof the harness is on the test database |
| `auth.test.js` | 25 | Registration, sign-in, the token cookie, `/auth/me`, 401 cases |
| `books.test.js` | 40 | Search, pagination, sorting, librarian-only writes, delete refusals |
| `categories.test.js` | 20 | Sections, name uniqueness, the refusal to delete a section in use |
| `loans.test.js` | 30 | Borrowing limits, overdue blocks, fines, per-record authorisation |
| `security.test.js` | 18 | Headers, CORS, body limits, rate limiting, injection attempts |

Coverage of `src/` stands at roughly 90% of statements and lines. The uncovered
remainder is mostly error paths that need a database failure to reach, such as the
connection-error translator and the 503 branch of the health check.

Some tests are there to pin down a specific decision rather than a happy path:

- **Two members, one copy.** Both borrow requests are issued with
  `Promise.all`; exactly one receives `201` and the other `409`, and the
  catalogue ends with `available_copies = 0` and one loan row. Without the row
  lock in the borrow transaction this is the test that fails.
- **`%` in a search box** returns nothing, proving the term is escaped before it
  reaches a `LIKE` pattern instead of matching the whole catalogue.
- **An unknown `sort` column** is rejected with `422`, because a sort column
  cannot be a bound parameter and so is checked against an allow-list.
- **`userId` in a borrow request** is refused outright, not ignored: accepting it
  would let one member create a loan in another's name.
- **Deleting a book or a section** is refused with `409` while loans or books
  stand in the way, and succeeds once they do not.

### A bug the suite found

The first run of the return tests failed with a constraint violation:
`returned_at` was being stamped from the Node process while `borrowed_at` came
from the database's own clock. This machine runs about a second behind Neon, so a
book returned immediately after borrowing was recorded as coming back before it
went out, and `loans_return_after_borrow` rightly refused it. The fix was to read
`now()` inside the return transaction so both ends of a loan are measured by one
clock. It is a small bug with an unpleasant failure mode — a `500` on an ordinary
return — and no amount of clicking through the interface had surfaced it.

## Deployment

The application is deployed to **Vercel**, with PostgreSQL hosted on **Neon**
(eu-central-1). The brief names Vercel as an allowed platform and places no
constraint on where the database is hosted.

[`vercel.json`](vercel.json) is the deployment as code: the whole configuration
lives in the repository rather than only in a dashboard, so it can be reviewed
in a diff and recreated from scratch. It contains no secret — every sensitive
value is an environment variable entered in the Vercel dashboard.

### Serverless, and what that changes

Vercel does not run a long-lived Node process. It runs the application as a
**serverless function**: the platform receives the request, starts or reuses an
instance, hands the request to an exported handler, and may stop the instance
once it goes quiet. An Express application is already a function of
`(req, res)`, so [`api/index.js`](api/index.js) does nothing but export it.
`src/server.js` is untouched and still starts a persistent server for local
development.

Four consequences, each dealt with explicitly:

| Persistent process | On Vercel |
| --- | --- |
| `app.listen(PORT)` binds a port | Nothing binds. The platform invokes the handler, so `api/index.js` exports the app instead of listening |
| `SIGTERM` drains the pool on shutdown | Instances are frozen and discarded by the platform. The shutdown code still runs locally and on any persistent host; it is simply never reached here |
| One connection pool for the whole service | One pool **per instance**. `PGPOOL_MAX` is kept small and the Neon **pooled** endpoint is used, so several warm instances cannot exhaust the database's connection limit between them |
| Rate-limit counters are global | Counters are **per instance**, so the effective limit is looser than the number configured. See *Rate limiting* below |

### What happens on a deploy

```
install: npm install
build:   npm run build:vendor   →  node scripts/copy-vendor.js
serve:   public/**              →  static, from the edge
         everything else        →  api/index.js  (the Express app)
```

`npm run build:vendor` copies Bootstrap's built CSS and JS out of
`node_modules` into `public/vendor/bootstrap`. On a persistent host
`src/app.js` serves those files straight from `node_modules`; a serverless
bundler only ships the files it can see referenced in code, and a directory
read at runtime is invisible to it, so without this step the pages would
deploy unstyled. The copy is a build artefact and is gitignored.

The single rewrite in `vercel.json` sends every path to the function. The
platform checks the filesystem **before** applying rewrites, so anything under
`public/` — pages, stylesheet, scripts, covers, fonts, the video — is served
from the edge and never reaches the function; only `/api/*` and genuinely
missing paths do. The function therefore sees the original URL and routes
exactly as it does locally, including the styled 404 page.

### The database is prepared deliberately, not on every build

`npm run db:deploy` ([`scripts/deploy.js`](scripts/deploy.js)) applies the
schema, loads the catalogue if the `books` table is empty, and refreshes the
demonstration accounts. It is run **from a workstation against the production
database**, not from the build, for a reason specific to this platform: Vercel
builds every preview branch as well as production, and a schema migration that
runs on every build would run from branches that were never meant to touch
live data.

Its two guards are unchanged:

- It **refuses to run against a database whose name ends in `test`**.
  `npm test` drops every table in `TEST_DATABASE_URL`; pointing a deployment at
  that same database would mean a test run wiping the live data.
- In production it **refuses to create the demonstration accounts without
  `SEED_LIBRARIAN_PASSWORD` and `SEED_MEMBER_PASSWORD`** (minimum 12
  characters). The development defaults are published in this repository, and a
  librarian account with a published password would let any visitor empty the
  catalogue of a publicly reachable application.

### Runtime configuration

- **No port binding.** There is no port to bind and no `PORT` to read. This is
  the one place where the serverless model changes the application's entry
  point rather than only its surroundings.
- **TLS termination and routing** are the platform's: Vercel terminates HTTPS
  at its edge and forwards the request inward, with `X-Forwarded-*` carrying
  the original protocol and client address. `app.set('trust proxy', 1)` makes
  Express read them, which matters because rate limiting keys on the client IP
  — without it every request would appear to come from the proxy and share one
  budget.
- **HSTS and `upgrade-insecure-requests`** are sent only in production, where
  TLS actually exists.
- **The authentication cookie** gains `Secure` in production, so it is never
  sent over plain HTTP.
- **Database TLS.** `PGSSL=true`, and the certificate is verified against the
  system CA store; Neon presents a certificate from a public CA, so
  `PGSSL_NO_VERIFY` stays unset.
- **Connection pooling.** `PGPOOL_MAX=3` against Neon's **pooled** endpoint.
  A serverless platform may hold several warm instances at once and each keeps
  its own pool, so the figure that matters is instances × pool size rather than
  pool size alone.
- **The application's own address** reaches the CORS allow-list without anyone
  copying it anywhere: Vercel publishes it as `VERCEL_PROJECT_PRODUCTION_URL`
  (and `VERCEL_URL` per deployment), and
  [`src/config/env.js`](src/config/env.js) reads both, adding the `https://`
  that Vercel's host-only value lacks. `RENDER_EXTERNAL_URL` is still read, so
  the same build runs unchanged on either platform.
- **Secrets** reach the process only as environment variables set in the
  dashboard. `.env` is gitignored and `JWT_SECRET` never exists in the
  repository. The configuration module refuses to start in production with a
  signing key shorter than 32 characters.

### Security headers, and the half the edge was serving

Anything under `public/` never reaches Express, and `helmet` is Express
middleware. The first deploy therefore served every page with no
Content-Security-Policy, no `X-Content-Type-Options`, no `X-Frame-Options`
and no `Referrer-Policy`, while `/api` responses carried all of them — the
wrong half to lose, since pages are where scripts execute.

The `headers` block in [`vercel.json`](vercel.json) restates those headers for
the edge. Its `source` is `/((?!api/).*)`: a negative lookahead excluding the
API, because the function sets them itself and configuring them in both places
would send each header twice.

That leaves one policy written down in two files, which is how security
policies drift apart. Three tests in
[`tests/security.test.js`](tests/security.test.js) read `vercel.json` and
compare it against what the application actually sends — the CSP directive by
directive, the other five headers value by value, and the path pattern, which
must exclude `/api` and include a page. Changing one copy and not the other
fails the suite.

`vercel.json` carries no explanatory comments because the format does not
allow them: Vercel validates the file against a schema and rejects unknown
properties, so a `"//"` key fails the build rather than being ignored. The
reasoning lives here instead.

### Rate limiting is weaker here, and that is a real trade-off

`express-rate-limit` keeps its counters in the memory of the process holding
them. With one long-lived process that is exactly the limit configured; with
several function instances, each counts separately, so an attacker spread
across instances gets more login attempts than the configured ten per fifteen
minutes suggests.

It is a weakening, not a hole, and it is worth being precise about what still
holds: bcrypt at cost 12 keeps every individual attempt expensive, the login
response does not reveal whether an address is registered, and the password
policy is enforced on the server. Making the limit exact across instances would
mean keeping the counters in PostgreSQL — a write on every request, against a
free-tier database, to tighten a limit that is one layer of several. The
trade-off is recorded here rather than left for a reader to discover.

### First deploy

1. Push to `main`.
2. Prepare the database once, from a workstation with `.env` pointing at the
   production database:

   ```
   SEED_LIBRARIAN_PASSWORD=... SEED_MEMBER_PASSWORD=... npm run db:deploy
   ```

3. In Vercel: **Add New → Project**, import this repository. `vercel.json` is
   detected; leave the framework preset as *Other*.
4. Add the environment variables under **Settings → Environment Variables**:
   `DATABASE_URL` (the Neon **pooled** connection string), `JWT_SECRET` (32
   characters or more), `PGSSL=true`, `PGPOOL_MAX=3`, and `CORS_ORIGINS` only
   if the API will be called from another origin.
5. Deploy, then check `GET /api/health` reports `"database": "connected"`.

Pushing to `main` redeploys. [`render.yaml`](render.yaml) is kept in the
repository: the application runs unmodified on a persistent host too, and the
contrast between the two is the subject of the section below.

### Why a managed platform rather than a server of my own

Serving the same application from a self-managed host would mean doing by hand
what Vercel does here: a reverse proxy (Nginx) terminating TLS and forwarding to
the Node process; certificates obtained and renewed, typically through Let's
Encrypt and a timer; a process manager (systemd or PM2) to restart the
application and start it at boot; firewall rules exposing 80 and 443 and nothing
else; log rotation; and operating-system patching. That is a worthwhile exercise
and gives far more control — any Nginx directive, any kernel setting, a choice
of hosts — but every one of those pieces is something to maintain and to get
wrong, and a certificate that silently fails to renew takes the site down. For
a coursework artefact that must be reliably available for a demonstration, the
managed platform is the better trade: the configuration that remains is small
enough to read in one file, and it is in version control.

## Environment variables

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
| `RENDER_EXTERNAL_URL` | Set by Render. Added to the CORS allow-list automatically |
| `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL` | Set by Vercel. Added to the CORS allow-list automatically, with the scheme supplied |

## Project layout

```
src/
  server.js        process start-up and graceful shutdown
  app.js           Express application, middleware pipeline, route mounting
  config/env.js    environment variable loading, validation and defaults
  db/index.js      PostgreSQL pool, parameterised query and transaction helpers
  routes/          Express routers, mapping URLs to controllers
  controllers/     request handling and response shaping
  services/        reusable logic: password hashing, token issuing
  middleware/      authentication, authorisation, validation, error handling
  repositories/    all SQL, one module per table group
  validators/      express-validator rule sets per endpoint
  utils/           AppError and small shared helpers
db/
  schema.sql       tables, constraints, indexes and triggers
  seed.sql         sample catalogue data for development
  drop.sql         teardown used by npm run db:reset
scripts/
  migrate.js       applies the schema
  deploy.js        schema + first-run catalogue + accounts, run before a deploy
  copy-vendor.js   copies Bootstrap into public/vendor for the static host
  seed.js          loads the sample catalogue
  seed-users.js    creates the demo accounts with hashed passwords
  seed-demo.js     members, loans and history, so the desk has something to show
public/            static frontend assets, served from the edge in production
api/
  index.js         Vercel entry point: exports the Express app as a handler
vercel.json        Vercel configuration: the deployment as code
render.yaml        Render Blueprint, kept for the persistent-host comparison
docs/
  running-on-a-new-pc.md  setting it up from nothing, step by step
  installation.md  installation reference
  user-guide.md    member and librarian guide
  api.md           REST API reference
  er-diagram.md    schema documentation
  er-diagram.svg   entity relationship diagram
  test-plan.md     test plan and coverage
tests/
  setup/           test environment guards, schema build, per-test reset
  helpers/         fixtures and a Supertest sign-in helper
  *.test.js        one suite per area: auth, books, categories, loans,
                   members, security, health
```

## Licence

Submitted as academic coursework. Not licensed for reuse.
