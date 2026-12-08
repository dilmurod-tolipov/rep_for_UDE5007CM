# Database schema

Five tables, four relationships, all one-to-many. PostgreSQL 14 or newer; the
authoritative definition is [`db/schema.sql`](../db/schema.sql), which this
document describes.

![Entity relationship diagram](er-diagram.svg)

The same diagram as Mermaid source, for anyone who would rather edit it than
redraw it:

```mermaid
erDiagram
    categories ||--o{ books : "classifies"
    books      ||--o{ loans : "is lent as"
    users      ||--o{ loans : "borrows"
    users      ||--o{ audit_log : "acts in"

    categories {
        serial      id PK
        varchar(80) name UQ "case-insensitive, min 2 chars"
        text        description
        timestamptz created_at
    }

    books {
        serial       id PK
        varchar(200) title
        varchar(160) author
        varchar(20)  isbn UQ
        integer      category_id FK "ON DELETE RESTRICT"
        smallint     published_year "1450-2100"
        smallint     total_copies ">= 0"
        smallint     available_copies "<= total_copies"
        text         cover_url
        text         description
        timestamptz  created_at
        timestamptz  updated_at
    }

    users {
        serial       id PK
        varchar(120) full_name
        varchar(255) email UQ "unique on lower(email)"
        varchar(255) password_hash "bcrypt, cost 12"
        varchar(20)  role "member | librarian"
        boolean      is_active
        timestamptz  created_at
        timestamptz  updated_at
    }

    loans {
        serial      id PK
        integer     user_id FK "ON DELETE CASCADE"
        integer     book_id FK "ON DELETE RESTRICT"
        timestamptz borrowed_at
        timestamptz due_at "> borrowed_at"
        timestamptz returned_at "NULL while out"
        integer     fine_cents ">= 0"
    }

    audit_log {
        bigserial   id PK
        integer     user_id FK "ON DELETE SET NULL"
        varchar(40) action
        varchar(40) entity
        integer     entity_id
        jsonb       details
        timestamptz created_at
    }
```

## The tables

### `users`

Members and librarians in one table, separated by `role`, because they differ
in what they may do rather than in what is known about them: both have a name,
an email address and a password. Two tables would mean duplicating all of that
and deciding which one a loan points at.

`password_hash` holds a bcrypt hash at cost 12 — never a password, in any
reversible form. `is_active` allows an account to be suspended without deleting
it, which would take the member's borrowing history with it; the authentication
middleware re-reads this flag on every request, so suspension takes effect
immediately rather than when a token expires.

Email uniqueness is enforced by a **functional unique index on `lower(email)`**,
not by a plain `UNIQUE` constraint. `Alice@x.com` and `alice@x.com` are the same
mailbox, and a plain constraint would let both be registered.

### `categories`

The sections of the library. `name` is unique. There is no nesting: a flat list
matches how a small library shelves its stock, and a self-referencing parent
column would add recursive queries for a hierarchy nothing in the system uses.

### `books`

A catalogue title, not a physical copy. `total_copies` is how many the library
owns, `available_copies` how many are on the shelf right now;
`CHECK (available_copies <= total_copies)` means the catalogue cannot claim to
have more copies free than it owns.

Modelling individual copies as rows was considered and rejected. It would be
more faithful — a real library tracks accession numbers — but every query in
this system asks "is a copy free?", never "which copy?", and the count answers
that in one column instead of an aggregate over a `copies` table.

`category_id` is `NOT NULL` with `ON DELETE RESTRICT`: every book belongs to a
section, and deleting a section that still holds books is refused by the
database as well as by the API.

### `loans`

The join between `users` and `books`, with the facts of the loan on it: when it
went out, when it is due, when it came back, what was charged.

`returned_at IS NULL` is what makes a loan *open*. Overdue status is not stored
— it is `due_at < now()` on an open loan, derived whenever a loan is read,
because a loan becomes overdue when the clock moves and nothing writes to the
row at that moment. A stored flag would need a scheduled job to stay true and
would be wrong between runs.

`fine_cents` is an integer number of cents, never a decimal. Binary floating
point cannot represent `0.1 + 0.2` exactly, and money a cent out is a bug a
library would notice. The fine is written when the loan closes, so the amount
actually charged survives a later change of policy.

Two constraints and one index carry rules the application also enforces, so
that a bug in the application cannot corrupt the data:

| Object | Rule |
| --- | --- |
| `loans_due_after_borrow` | `due_at > borrowed_at` |
| `loans_return_after_borrow` | `returned_at IS NULL OR returned_at >= borrowed_at` |
| `loans_one_open_per_user_book` | Unique on `(user_id, book_id)` **where `returned_at IS NULL`** — one member cannot hold two copies of the same title, while still allowing them to borrow it again next year |

That last one is a **partial** unique index, which is the only way to express
"unique among the open rows". A plain unique constraint would forbid a member
ever borrowing the same book twice.

`user_id` cascades on delete — removing a member removes their loans — while
`book_id` restricts, so a title cannot be deleted out from under a loan record.

### `audit_log`

Append-only trail of privileged actions: who did what, to which entity, with a
small JSON summary. `user_id` is `ON DELETE SET NULL` rather than cascading,
because the record of an action should outlive the account that performed it;
the entry remains, no longer attributed.

`details` is `jsonb` because the useful detail differs by action — a borrow
records a due date, a book update records the changed title — and a column per
action would be mostly nulls.

## Indexes

| Index | Serves |
| --- | --- |
| `users_email_lower_key` | Sign-in, and case-insensitive uniqueness |
| `books_category_id_idx` | Filtering the catalogue by section |
| `books_title_lower_idx`, `books_author_lower_idx` | Case-insensitive catalogue search |
| `loans_user_id_idx`, `loans_book_id_idx` | A member's history; a title's loans |
| `loans_open_due_idx` | Partial, on `due_at` where `returned_at IS NULL` — the overdue report reads only open loans, so the index holds only those rows |
| `loans_one_open_per_user_book` | The borrowing rule above |
| `audit_log_created_at_idx` | The trail, newest first |

## Normalisation

The schema is in third normal form. Every non-key column depends on the whole
key and nothing else: an author's name lives on the book rather than being
repeated per loan, a section name lives in `categories` rather than being typed
into every book row, and a member's name lives in `users` rather than being
copied onto each loan.

`available_copies` is the one deliberate exception — it is derivable from
`total_copies` minus the open loans for that book, so storing it is a
denormalisation. It is kept because availability is read on every catalogue
page and written only when a book is borrowed or returned, and because the
borrow transaction already locks the book row with `SELECT ... FOR UPDATE`,
which is what keeps the stored count honest. The alternative — a `COUNT` over
`loans` on every catalogue request — would be correct by construction but would
make the commonest query in the system the most expensive.

## Triggers

`set_updated_at()` is a single trigger function attached to `users` and
`books`. Keeping `updated_at` accurate in the database means no code path can
forget to set it — including a manual `UPDATE` run against the database by hand.
