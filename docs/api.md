# API reference

Library Management System — REST API, version 1.

Every endpoint is under `/api`. Requests and responses are JSON
(`Content-Type: application/json`); request bodies are capped at 100 kB.

- **Base URL, development:** `http://localhost:3000/api`
- **Base URL, deployed:** `https://rep-for-ude-5007-cm.vercel.app/api`

This document is the reference. The reasoning behind the design — why copy
counts are derived, why deletion is restricted, why fines are stored in cents —
is in the [README](design-notes.md#the-api).

## Contents

- [Authentication](#authentication)
- [Conventions](#conventions)
- [Errors](#errors)
- [Rate limits](#rate-limits)
- [Resource shapes](#resource-shapes)
- [Endpoints](#endpoints)
  - [Health](#get-apihealth)
  - [Auth](#post-apiauthregister)
  - [Books](#get-apibooks)
  - [Categories](#get-apicategories)
  - [Loans](#post-apiloans)
  - [Members](#get-apiusers)
  - [Activity](#get-apiaudit)

## Authentication

Signing in issues a JSON Web Token (HS256) that identifies the user for two
hours. It can be presented in either of two ways, and the API accepts both on
every protected endpoint:

| Credential | Sent as | Used by |
| --- | --- | --- |
| Cookie | `Cookie: lms_token=<jwt>` — set automatically by `POST /api/auth/login` | The browser frontend |
| Bearer token | `Authorization: Bearer <jwt>` | API clients, Postman, `curl` |

The cookie is `HttpOnly` (unreadable from JavaScript, so a cross-site scripting
flaw cannot steal it), `SameSite=Lax` (not sent on a cross-site POST, which
blocks the simple CSRF case) and `Secure` in production (never sent over plain
HTTP). The bearer token exists because an API client has nowhere to put a
cookie.

The token carries the user id, the role and an expiry; it is signed, not
encrypted, so it is readable but not forgeable. Authorisation is **not** taken
from the token alone: every protected request re-reads the user from the
database, so deactivating an account takes effect immediately rather than when
the token happens to expire.

### Roles

| Role | May |
| --- | --- |
| *(no account)* | Browse the catalogue and the sections |
| `member` | Borrow, return their own loans, read their own history |
| `librarian` | Everything a member may, plus manage books and sections, read every loan, and return any loan |

A new registration is always a `member`. A `role` field in a registration
request is ignored, not honoured: role is assigned by the system.

## Conventions

- **Ids** are positive integers. A non-numeric id is `422`, not `404`.
- **Money** is always sent as an integer number of cents, alongside a
  pre-formatted string (`{ "cents": 150, "formatted": "$1.50" }`). The client
  never does currency arithmetic.
- **Timestamps** are ISO 8601 with a timezone offset, as produced by
  PostgreSQL `TIMESTAMPTZ`.
- **Field names** are `camelCase` in JSON and `snake_case` in the database; the
  repository layer translates between them.
- **Unknown query parameters** are ignored, but a *known* parameter with a bad
  value is rejected with `422` rather than silently dropped — a typo in a
  filter should not quietly return the whole catalogue.
- **Lists** are paginated and return a `pagination` object. An empty result is
  `200` with an empty array, never `404`: the collection exists, it just has no
  matching members.

```json
"pagination": {
  "page": 1,
  "pageSize": 12,
  "total": 13,
  "totalPages": 2,
  "hasNext": true,
  "hasPrevious": false
}
```

## Errors

Every failure uses one shape, so a client can handle them uniformly:

```json
{
  "error": {
    "message": "Human-readable explanation.",
    "code": "VALIDATION_FAILED",
    "details": [ { "field": "email", "message": "Please enter a valid email address." } ]
  }
}
```

`details` is present only on validation failures. `message` is written for an
end user and is displayed directly by the frontend.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `INVALID_JSON` | The body is not valid JSON |
| `400` | `REQUEST_ABORTED` | The client disconnected mid-request |
| `401` | `UNAUTHENTICATED` | No credential, or an invalid, expired or forged token, or a deactivated account |
| `403` | `FORBIDDEN` | Signed in, but not permitted — a member on a librarian endpoint, or anyone on another member's record |
| `404` | `NOT_FOUND` | No such route, or no such record |
| `409` | `CONFLICT` | A clash with current state: duplicate ISBN or section name, copies on loan, existing borrowing history, a lending rule refused |
| `413` | `PAYLOAD_TOO_LARGE` | Body over 100 kB |
| `415` | `UNSUPPORTED_ENCODING` | Unsupported content encoding |
| `422` | `VALIDATION_FAILED` | One or more fields failed validation |
| `429` | `RATE_LIMITED` | Too many requests from this address |
| `500` | `INTERNAL_ERROR` | Unexpected fault. Details are logged server-side only and never returned |

`401` and `403` are kept distinct deliberately: `401` tells the frontend to send
the visitor to the sign-in page, `403` tells it to show a "not allowed" message
to someone already signed in.

## Rate limits

Two tiers, both keyed on the client IP address, both sending the standard
`RateLimit` and `RateLimit-Policy` headers:

| Scope | Default limit | Window |
| --- | --- | --- |
| Everything under `/api` | 300 requests | 15 minutes |
| `POST /api/auth/login`, `POST /api/auth/register` | 10 **failed** attempts | 15 minutes |

A successful sign-in does not count against the tighter limit, so somebody who
simply signs in often is never locked out; only failures accumulate. Both
limiters run before the body is parsed, so a request over the limit is rejected
without a password ever being hashed.

## Resource shapes

### Book

```json
{
  "id": 1,
  "title": "Clean Code",
  "author": "Robert C. Martin",
  "isbn": "9780132350884",
  "publishedYear": 2008,
  "totalCopies": 4,
  "availableCopies": 3,
  "isAvailable": true,
  "coverUrl": "/img/covers/9780132350884.jpg",
  "description": "A handbook of agile software craftsmanship...",
  "createdAt": "2026-12-04T10:15:00.000Z",
  "category": { "id": 1, "name": "Computer Science" }
}
```

`isAvailable` is `availableCopies > 0`, computed by the server so that every
client agrees on what "available" means.

### Loan

```json
{
  "id": 46,
  "borrowedAt": "2026-11-18T09:00:00.000Z",
  "dueAt": "2026-12-02T09:00:00.000Z",
  "returnedAt": null,
  "fineCents": 0,
  "isOpen": true,
  "isOverdue": true,
  "daysOverdue": 6,
  "accruingFineCents": 150,
  "book":   { "id": 7, "title": "...", "author": "...", "isbn": "...", "coverUrl": "..." },
  "member": { "id": 3, "name": "Demo Member", "email": "member@library.test" }
}
```

`isOverdue`, `daysOverdue` and `accruingFineCents` are derived when the loan is
read, not stored: a loan becomes overdue because the clock moved, not because
anything wrote to the row. `accruingFineCents` is what would be owed if the book
came back now. Once a loan is closed, `fineCents` is what was actually charged,
`daysOverdue` is measured to the date it came back rather than to today, and
`accruingFineCents` mirrors the recorded fine.

### Category

```json
{ "id": 1, "name": "Computer Science", "description": "Programming, algorithms...", "bookCount": 4 }
```

`bookCount` is present on the list endpoint only.

### Policy

Loan endpoints include the rules they are applying, so a dashboard can explain
itself without hard-coding the numbers:

```json
"policy": { "loanPeriodDays": 14, "maxActiveLoans": 5, "finePerDayCents": 25, "fineCapCents": 2000 }
```

### User

```json
{ "id": 3, "fullName": "Demo Member", "email": "member@library.test", "role": "member", "createdAt": "..." }
```

No password field ever appears in a response, in any form.

---

# Endpoints

## `GET /api/health`

Liveness and readiness probe. Public. Used by the hosting platform's health
check.

```http
GET /api/health
```

```json
{ "status": "ok", "uptimeSeconds": 412, "timestamp": "2026-12-08T09:17:26.650Z", "database": "connected" }
```

| Status | Meaning |
| --- | --- |
| `200` | The process is running and PostgreSQL answered a query |
| `503` | The process is running but the database is unreachable; `status` is `degraded` and `database` is `unreachable` |

A `503` rather than a `200` is deliberate: an application that cannot reach its
data is not healthy, and the platform should treat it as such.

---

## `POST /api/auth/register`

Creates a member account. Public.

```http
POST /api/auth/register
Content-Type: application/json

{
  "fullName": "Dilmurod Tolipov",
  "email": "d.tolipov@example.com",
  "password": "Str0ngPass!"
}
```

| Field | Rules |
| --- | --- |
| `fullName` | Required. 2–120 characters. Letters, spaces, apostrophes, hyphens and full stops |
| `email` | Required. Valid address, 255 characters or fewer. Normalised and matched case-insensitively |
| `password` | Required. At least 8 characters, at most 72 **bytes** (bcrypt's own limit), containing at least one letter and one digit |

```json
{ "user": { "id": 4, "fullName": "Dilmurod Tolipov", "email": "d.tolipov@example.com", "role": "member", "createdAt": "..." } }
```

| Status | Meaning |
| --- | --- |
| `201` | Created. The user is returned without any password field |
| `409` | That email address is already registered |
| `422` | Validation failure; `details` names each field |

Registering does not sign the new member in: the frontend follows a successful
registration with a login request.

---

## `POST /api/auth/login`

Public, rate-limited.

```http
POST /api/auth/login
Content-Type: application/json

{ "email": "member@library.test", "password": "Member#2026" }
```

```http
HTTP/1.1 200 OK
Set-Cookie: lms_token=eyJhbGciOi...; Max-Age=7200; Path=/; HttpOnly; SameSite=Lax
```

```json
{
  "user": { "id": 3, "fullName": "Demo Member", "email": "member@library.test", "role": "member" },
  "token": "eyJhbGciOi...",
  "expiresAt": "2026-12-08T11:17:28.000Z"
}
```

| Status | Meaning |
| --- | --- |
| `200` | Signed in. Token in the body and in the cookie |
| `401` | Wrong password, unknown account, or a deactivated account |
| `422` | The email or password field was missing or malformed |
| `429` | Too many failed attempts from this address |

All three `401` cases return **the same** message. Telling a caller that an
address exists but the password is wrong would turn this endpoint into a way to
enumerate members. For the same reason an unknown address is still compared
against a dummy hash, so the response takes as long either way.

---

## `POST /api/auth/logout`

Clears the cookie. Always `200`, so the frontend can call it without checking
whether a session exists. A bearer token cannot be revoked server-side — it
stays valid until it expires — so an API client simply discards it.

---

## `GET /api/auth/me`

The signed-in user. Requires a credential.

| Status | Meaning |
| --- | --- |
| `200` | `{ "user": { ... } }` |
| `401` | No credential, an invalid, expired or forged token, or an account that has since been deactivated |

---

## `GET /api/auth/session`

The same information, but never an error: `200` with `{ "user": null }` for a
visitor. The frontend calls this on every page load to decide what to show, and
a `401` there would be a normal condition reported as a failure.

---

## `GET /api/books`

Public catalogue search. Every parameter is optional.

| Parameter | Values | Default |
| --- | --- | --- |
| `q` | Free text, 120 characters or fewer. Matched case-insensitively against title, author and ISBN | — |
| `categoryId` | Positive integer | — |
| `available` | `true` to hide titles with no free copy | `false` |
| `sort` | `title`, `author`, `year`, `added`, `availability` | `title` |
| `order` | `asc`, `desc` | `asc` |
| `page` | 1–10000 | `1` |
| `pageSize` | 1–50 | `12` |

```http
GET /api/books?q=network&available=true&sort=year&order=desc&page=1&pageSize=12
```

```json
{
  "books": [ { "id": 2, "title": "Computer Networking: A Top-Down Approach", "isAvailable": true, "category": { "id": 1, "name": "Computer Science" } } ],
  "pagination": { "page": 1, "pageSize": 12, "total": 1, "totalPages": 1, "hasNext": false, "hasPrevious": false }
}
```

| Status | Meaning |
| --- | --- |
| `200` | Results, possibly an empty array |
| `422` | An unknown `sort` value, a `pageSize` above the cap, or a malformed filter |

A `%` or `_` in `q` matches those characters literally: `LIKE` metacharacters
are escaped, so they cannot become a wildcard that returns the whole catalogue.

---

## `GET /api/books/:id`

Public. One book.

| Status | Meaning |
| --- | --- |
| `200` | `{ "book": { ... } }` |
| `404` | No book has that id |
| `422` | The id is not a positive integer |

---

## `POST /api/books`

**Librarian only.** Adds a title to the catalogue.

```http
POST /api/books
Authorization: Bearer <token>
Content-Type: application/json

{
  "title": "Refactoring",
  "author": "Martin Fowler",
  "isbn": "9780134757599",
  "categoryId": 1,
  "publishedYear": 2018,
  "totalCopies": 3,
  "coverUrl": "/img/covers/9780134757599.jpg",
  "description": "Improving the design of existing code."
}
```

| Field | Rules |
| --- | --- |
| `title` | Required. 1–200 characters |
| `author` | Required. 1–160 characters |
| `isbn` | Required. 10 or 13 digits, hyphens optional, trailing `X` allowed. Unique across the catalogue |
| `categoryId` | Required. Must name an existing section |
| `publishedYear` | Optional. 1450–2100 |
| `totalCopies` | Required. 0–1000. Zero is valid: a withdrawn title keeps its record |
| `coverUrl` | Optional. Either a path on this site (`/img/covers/x.jpg`) or an absolute `http`/`https` URL. 500 characters or fewer |
| `description` | Optional. 2000 characters or fewer |
| `availableCopies` | **Must not be sent.** Managed by the system; sending it is `422` |

| Status | Meaning |
| --- | --- |
| `201` | Created. Every copy starts on the shelf |
| `401` | No credential |
| `403` | Signed in as a member |
| `409` | That ISBN is already in the catalogue; the message names the title holding it |
| `422` | Validation failure, including an unknown `categoryId` |

A protocol-relative `//other.example/x.jpg`, a `data:` payload and a
`javascript:` value are each refused with `422`, so `coverUrl` cannot become a
way to pull in — or run — something from elsewhere.

---

## `PUT /api/books/:id`

**Librarian only.** Full replacement of the editable fields; the body rules are
identical to `POST`.

| Status | Meaning |
| --- | --- |
| `200` | Updated |
| `401` / `403` | Not signed in / not a librarian |
| `404` | No book has that id |
| `409` | The new ISBN belongs to another title, or `totalCopies` is below the number currently on loan |
| `422` | Validation failure |

Changing `totalCopies` moves `availableCopies` by the same amount, so copies
already on loan stay accounted for: adding two copies makes two more
borrowable; removing one takes it off the shelf rather than recalling it from a
reader.

---

## `DELETE /api/books/:id`

**Librarian only.**

| Status | Meaning |
| --- | --- |
| `204` | Deleted. No body |
| `401` / `403` | Not signed in / not a librarian |
| `404` | No book has that id |
| `409` | Copies are on loan, or the title has borrowing history |

A title that has ever been borrowed cannot be deleted: removing it would erase
part of members' loan records. To withdraw such a title from circulation, set
`totalCopies` to `0`; the message says so.

---

## `GET /api/categories`

Public. Every section with the number of books filed under it.

```json
{ "categories": [ { "id": 1, "name": "Computer Science", "description": "...", "bookCount": 4 } ] }
```

## `GET /api/categories/:id`

Public. `200`, `404` for an unknown id, `422` for a non-numeric one.

## `POST /api/categories` · `PUT /api/categories/:id`

**Librarian only.**

| Field | Rules |
| --- | --- |
| `name` | Required. 2–80 characters. Unique, case-insensitively |
| `description` | Optional. 500 characters or fewer |

| Status | Meaning |
| --- | --- |
| `201` / `200` | Created / updated |
| `401` / `403` | Not signed in / not a librarian |
| `404` | (`PUT`) No section has that id |
| `409` | A section with that name already exists; the message names it |
| `422` | Validation failure |

On update the uniqueness check ignores the row being edited, so saving a
section without renaming it is not a conflict with itself.

## `DELETE /api/categories/:id`

**Librarian only.**

| Status | Meaning |
| --- | --- |
| `204` | Deleted |
| `401` / `403` | Not signed in / not a librarian |
| `404` | No section has that id |
| `409` | The section still holds books; the message says how many |

Every book must belong to a section, so books have to be moved to another
section before the one holding them can be deleted.

---

## `POST /api/loans`

Takes a copy off the shelf. **Any signed-in user**, but it means two different
things depending on who is asking.

A **member** borrows for themselves:

```http
POST /api/loans
Authorization: Bearer <token>
Content-Type: application/json

{ "bookId": 7 }
```

A **librarian** issues to a member at the desk, and must say which one:

```http
POST /api/loans
Content-Type: application/json

{ "bookId": 7, "userId": 12 }
```

| Field | Rules |
| --- | --- |
| `bookId` | Required. Positive integer |
| `userId` | **Member: must not be sent** — who is borrowing comes from the token, and sending it is `422`. **Librarian: required** — staff do not borrow on their own ticket, and omitting it is `422` |

A librarian issuing to another librarian is `409`, and so is issuing to a
suspended account. A `userId` that matches nobody is `404`.

```json
{
  "loan": { "id": 47, "dueAt": "2026-12-22T09:00:00.000Z", "isOpen": true, "book": { ... }, "member": { ... } },
  "policy": { "loanPeriodDays": 14, "maxActiveLoans": 5, "finePerDayCents": 25, "fineCapCents": 2000 }
}
```

| Status | Meaning |
| --- | --- |
| `201` | Borrowed. Due in `loanPeriodDays` days |
| `401` | Not signed in |
| `404` | No book has that id |
| `409` | A lending rule refused it — see below |
| `422` | Validation failure |

Each `409` has its own message:

| Situation | Message |
| --- | --- |
| The member already holds that title | *You already have this title on loan.* |
| Something of theirs is overdue | *You have 1 overdue item. Please return it before borrowing anything else.* |
| They are at the limit | *You already have 5 items on loan, which is the limit of 5.* |
| No copy is free | *Every copy of this title is currently on loan.* |
| Issued to a member of staff | *Library staff do not borrow on their own ticket. Issue this to a member instead.* |
| Issued to a suspended account | *Ada Lovelace's account is suspended, so nothing can be issued to it.* |

The order matters: an overdue item blocks borrowing before availability is even
considered.

When a librarian is issuing, the first three messages are rewritten in the
third person and name the member — *Ada Lovelace has 1 overdue item. They must
return it before borrowing anything else.* The librarian is the one reading
the message, so "you" would be about the wrong person.

---

## `PATCH /api/loans/:id/return`

Returns a borrowed copy. **The borrower, or any librarian** — books come back
over the desk.

```http
PATCH /api/loans/46/return
Authorization: Bearer <token>
```

```json
{
  "loan": { "id": 46, "isOpen": false, "returnedAt": "...", "fineCents": 150 },
  "daysOverdue": 6,
  "fine": { "cents": 150, "formatted": "$1.50" }
}
```

| Status | Meaning |
| --- | --- |
| `200` | Returned. The copy is back on the shelf and any fine is recorded |
| `401` | Not signed in |
| `403` | The loan belongs to another member and you are not a librarian |
| `404` | No loan has that id |
| `409` | Already returned |

Fines are charged per whole day late at `finePerDayCents`, capped at
`fineCapCents`. Part of a day does not count, so a book four hours late is not
a day late.

---

## `GET /api/loans/my`

The signed-in member's own borrowing history, newest first. **Any signed-in
user.** The member id comes from the token, so one member cannot read another's
history by editing a URL.

| Parameter | Values | Default |
| --- | --- | --- |
| `status` | `open`, `returned`, `overdue`, `all` | `all` |
| `sort` | `borrowed`, `due`, `returned`, `title`, `member` | `borrowed` |
| `order` | `asc`, `desc` | `desc` |
| `page` | 1–10000 | `1` |
| `pageSize` | 1–50 | `10` |

```json
{
  "loans": [ { ... } ],
  "summary": {
    "openLoans": 2, "overdueLoans": 1, "returnedLoans": 5,
    "finesChargedCents": 300, "finesAccruingCents": 100,
    "finesCharged":  { "cents": 300, "formatted": "$3.00" },
    "finesAccruing": { "cents": 100, "formatted": "$1.00" }
  },
  "pagination": { ... },
  "policy": { ... }
}
```

The summary covers the member's whole history, not the current page, so a
dashboard needs one request rather than several.

---

## `GET /api/loans`

Every loan in the library. **Librarian only** — `403` for a member.

The same parameters as `/api/loans/my`, plus:

| Parameter | Values |
| --- | --- |
| `userId` | Positive integer. Loans belonging to one member |
| `bookId` | Positive integer. Loans of one title |
| `q` | Free text over member name, member email and book title |

`status=overdue` is the overdue report the librarian dashboard uses.

---

## `GET /api/loans/:id`

One loan. **The borrower, or any librarian.**

| Status | Meaning |
| --- | --- |
| `200` | `{ "loan": { ... }, "policy": { ... } }` |
| `401` | Not signed in |
| `403` | Another member's loan |
| `404` | No loan has that id |

---

## `GET /api/users`

The member register. **Librarian only** — this is a list of real people and
their email addresses, so it is not reachable by the members it describes.

| Query | Default | Notes |
| --- | --- | --- |
| `q` | — | Matches name or email. `%` and `_` are treated as text |
| `role` | `all` | `member`, `librarian` or `all` |
| `status` | `all` | `active`, `suspended` or `all` |
| `sort` | `name:asc` | `name`, `joined`, `onloan`, `overdue`, `owed`, each with a direction. An unrecognised value is `422`, never interpolated into the query |
| `page`, `pageSize` | `1`, `20` | `pageSize` at most 100 |

```json
{
  "members": [
    {
      "id": 12, "fullName": "Ada Lovelace", "email": "ada@library.test",
      "role": "member", "isActive": true, "joinedAt": "2026-03-04T10:12:00.000Z",
      "openLoans": 2, "overdueLoans": 1, "totalLoans": 9,
      "finesCharged": { "cents": 275, "formatted": "$2.75" }
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 16, "totalPages": 1, "hasNext": false, "hasPrevious": false }
}
```

The borrowing figures are aggregated in the same statement that fetches the
page, and the total comes from a window function, so a register of any size is
one query rather than one per member plus a count.

A password hash is never returned: every query but the login lookup selects a
fixed list of columns that does not include it.

| Status | Meaning |
| --- | --- |
| `200` | The page |
| `401` | Not signed in |
| `403` | Signed in as a member |
| `422` | A bad filter or sort |

---

## `GET /api/users/:id`

One account with its whole borrowing history. **Librarian only.**

```json
{
  "member": { "id": 12, "fullName": "Ada Lovelace", "...": "as above" },
  "summary": { "openLoans": 2, "overdueLoans": 1, "finesCharged": { "...": "" }, "finesAccruing": { "...": "" } },
  "loans": [ { "id": 47, "book": { "...": "" }, "isOpen": true, "isOverdue": true, "daysOverdue": 3 } ]
}
```

| Status | Meaning |
| --- | --- |
| `200` | The record |
| `401` / `403` | Not signed in / not staff |
| `404` | No account has that id |

---

## `PATCH /api/users/:id`

Suspends, restores or re-roles an account. **Librarian only.**

```http
PATCH /api/users/12
Content-Type: application/json

{ "isActive": false }
```

| Field | Rules |
| --- | --- |
| `isActive` | Optional boolean. `false` suspends, `true` restores |
| `role` | Optional, `member` or `librarian` |

At least one of the two is required; neither a name, an email nor a password
can be changed here. Those belong to the account holder, not to the desk.

Nothing is deleted. Suspension sets `is_active` false, which authentication
checks on **every** request rather than trusting the token, so access ends on
the suspended account's next call. Borrowing history is kept.

| Status | Meaning |
| --- | --- |
| `200` | `{ "member": { ... } }`, the account as it now stands |
| `401` / `403` | Not signed in / not staff |
| `404` | No account has that id |
| `409` | A refusal that protects the system — below |
| `422` | Bad field, or an empty change |

Two `409`s exist so that the library cannot be locked out of itself:

| Situation | Message |
| --- | --- |
| A librarian suspending or demoting themselves | *You cannot suspend or demote your own account. Ask another librarian to do it.* |
| The last active librarian | *This is the only active librarian. Promote another member before changing this account.* |

Both are enforced in the controller rather than the interface, so an API
client meets them too.

---

## `GET /api/audit`

The trail of privileged actions, newest first. **Librarian only.**

| Query | Default | Notes |
| --- | --- | --- |
| `limit` | `50` | 1 to 200 |

```json
{
  "entries": [
    {
      "id": 142, "action": "loan.issue", "entity": "loan", "entityId": 47,
      "details": { "bookId": 7, "dueAt": "2026-12-25T09:00:00.000Z", "issuedTo": "ada@library.test" },
      "at": "2026-12-11T09:00:00.000Z", "by": "Layla Karimova"
    }
  ]
}
```

`by` is the acting user, which for a desk issue is the librarian and not the
borrower: the trail answers "who did this". It is `null` when the account that
acted has since been deleted — the foreign key is `ON DELETE SET NULL`, so the
record outlives the user.

Actions recorded: `book.create`, `book.update`, `book.delete`,
`category.create`, `category.update`, `category.delete`, `loan.borrow`,
`loan.issue`, `loan.return`, `user.suspend`, `user.restore`, `user.role`.

| Status | Meaning |
| --- | --- |
| `200` | The entries |
| `401` / `403` | Not signed in / not staff |
| `422` | `limit` out of range |

---

## Trying it with `curl`

```bash
# Browse without an account
curl -s http://localhost:3000/api/books?pageSize=3

# Sign in, keeping the cookie
curl -s -c jar.txt -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"member@library.test","password":"Member#2026"}'

# Borrow, using the cookie
curl -s -b jar.txt -X POST http://localhost:3000/api/loans \
  -H 'Content-Type: application/json' -d '{"bookId":1}'

# The same, with a bearer token instead
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"member@library.test","password":"Member#2026"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/loans/my
```

## Audit trail

Every privileged write — creating, updating or deleting a book or a section,
borrowing, issuing, returning, and any change to an account — appends a row to
`audit_log` recording the acting user, the action, the entity and a small JSON
summary. The table is append-only: `GET /api/audit` reads it back for staff,
and no endpoint edits or removes an entry. A failure to write an audit row is
logged but never aborts the action it describes, because losing the record of
a return is better than refusing to accept the book.
