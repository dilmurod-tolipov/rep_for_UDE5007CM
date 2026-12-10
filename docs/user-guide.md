# User guide

City Library — how to use the application. Two audiences: **members**, who
borrow books, and **librarians**, who look after the catalogue and the desk.

## Contents

- [Getting started](#getting-started)
- [For members](#for-members)
  - [Joining](#joining-the-library)
  - [Finding a book](#finding-a-book)
  - [Borrowing](#borrowing-a-book)
  - [My loans](#my-loans)
  - [Returning](#returning-a-book)
  - [Fines](#fines)
- [For librarians](#for-librarians)
  - [The staff desk](#the-staff-desk)
  - [Loans and returns](#loans-and-returns)
  - [Managing the catalogue](#managing-the-catalogue)
  - [Managing sections](#managing-sections)
  - [Issuing a book at the desk](#issuing-a-book-at-the-desk)
  - [Members](#members)
  - [Activity](#activity)
- [Accessibility](#accessibility)
- [Common questions](#common-questions)

## Getting started

Open <https://rep-for-ude-5007-cm.vercel.app>. If nobody has used the site for a while the
first page may take a second or two longer than usual while the server starts
up; after that it is immediate. Anyone — signed in or not — can browse the
whole catalogue; an account is needed only to borrow.

| Page | Who |
| --- | --- |
| Home | Everyone |
| Catalogue | Everyone |
| My loans | Members and librarians |
| Staff desk | Librarians only |

The navigation bar changes with who you are: a visitor sees **Join** and
**Sign in**, a member sees **My loans**, a librarian also sees **Staff desk**.

### The demonstration accounts

| Role | Email | Password |
| --- | --- | --- |
| Librarian | `librarian@library.test` | `Librarian#2026` |
| Member | `member@library.test` | `Member#2026` |

(On a deployed instance these passwords are set separately and are not the ones
above.)

---

# For members

## Joining the library

**Join** in the navigation bar, or **Join the library** on the home page.

You need a name, an email address and a password of at least 8 characters
containing at least one letter and one number. The form checks as you type and
explains anything it does not accept, field by field.

Every new account is a **member**. Librarian accounts are created by the
library, not by signing up.

Registering does not sign you in — you are taken to the sign-in page, where the
email address is already filled in.

## Signing in

**Sign in**, then your email address and password. You stay signed in for two
hours, after which you are asked again.

If you get it wrong, the message is the same whether the address is unknown or
the password is wrong. That is deliberate: a more specific message would let
anyone discover which email addresses have accounts here.

Too many failed attempts in a row from the same connection will be blocked for
a few minutes.

## Finding a book

The **Catalogue** page lists everything the library holds.

- **Search** matches the title, the author and the ISBN at once. Results update
  as you type — there is no button to press.
- **Section** narrows to one part of the library.
- **Only available** hides titles with every copy out.
- **Sort by** title, author, year, recently added, or how many copies are free.

Each card shows the cover, the title, the author, the section and how many
copies are free. **Details** opens the full description, the ISBN, the
publication year and the copy count.

If nothing matches, the page says so rather than showing an empty grid. Long
result sets are paged; the controls are at the bottom.

## Borrowing a book

On a card with a free copy, press **Borrow**. If you are not signed in you are
taken to the sign-in page first, and back to the catalogue afterwards.

The book is yours for **14 days**. A confirmation gives the date it is due, and
the copy count drops by one immediately.

Borrowing is refused, with an explanation, if:

| | |
| --- | --- |
| You already have that title | You cannot hold two copies of the same book |
| Every copy is out | Try the **Only available** filter |
| You have **5** books already | Five open loans is the limit |
| Something of yours is **overdue** | Return it first — this one blocks everything else |

## My loans

**My loans** shows everything you have borrowed, newest first, with a summary
across the top: how many are out, how many are overdue, and what you owe.

Each loan shows the title, the date borrowed, the date due and its state:

| Badge | Meaning |
| --- | --- |
| **On loan** | Out, not yet due |
| **Overdue** | Past its due date. The row is tinted, and the fine so far is shown |
| **Returned** | Brought back. Shows the date and any fine charged |

Use the filter to show only open, only overdue or only returned loans.

## Returning a book

Press **Return** beside the loan. You can also hand the book to a librarian,
who will do it at the desk — the result is the same.

The copy goes back on the shelf at once, and if it was late the fine is
calculated and recorded against that loan.

## Fines

| | |
| --- | --- |
| Rate | 25¢ for each whole day late |
| Cap | $20.00 per loan |
| Counting | Whole days only — four hours late is not a day late |

While a book is out and overdue, the amount shown is what you would owe if you
returned it now, and it grows each day. Once returned, the figure is fixed: it
is what you were charged, and a later change to the library's rates does not
alter it.

The application records fines. It does not take payment.

---

# For librarians

A librarian can do everything a member can, and also has the **Staff desk**.

## The staff desk

Five figures across the top:

| Tile | |
| --- | --- |
| **Titles catalogued** | Distinct titles, not copies |
| **Members registered** | Every account, staff included |
| **On loan** | Open loans across the library |
| **Overdue** | Open loans past their due date. Red when above zero |
| **Fines charged** | Total recorded against returned loans |

Below them, five tabs: **Loans**, **Catalogue**, **Sections**, **Members** and
**Activity**.

A librarian account is for running the library, not for borrowing from it.
There is no **My loans** page for staff, the catalogue offers *Issue it at the
desk* where a member sees *Borrow this title*, and the system refuses a loan
whose borrower is a member of staff. Everything a librarian does for a
borrower is done in that borrower's name.

## Loans and returns

The **Loans** tab lists every loan in the library, with the member's name
alongside the title.

- **Search** covers the member's name, their email address and the book title.
- **Status** filters to open, overdue or returned. **Overdue** is the report to
  work from.
- **Return** beside any loan takes the book back over the desk, whoever
  borrowed it. The confirmation names the member and the fine, if there is one.

Overdue rows are tinted and marked with how many days late they are, so the
list can be scanned without reading every date.

## Managing the catalogue

The **Books** tab is the catalogue with editing controls.

**Add a book** opens a form:

| Field | |
| --- | --- |
| Title, Author | Required |
| ISBN | Required, unique. 10 or 13 digits, hyphens optional |
| Section | Required — every book belongs to one |
| Published year | Optional, 1450–2100 |
| Copies | Required. How many the library owns |
| Cover image | Optional. A path such as `/img/covers/name.jpg`, or an `https://` address |
| Description | Optional |

**Edit** changes any of those. Note how copies behave: you set how many the
library *owns*, and the number *available* moves with it. Add two copies and
two more become borrowable; remove one and it comes off the shelf rather than
being recalled from a reader. You cannot reduce the total below the number
currently on loan — the form says how many are out.

**Delete** removes a title, but only one that has never been borrowed. A book
with any loan history cannot be deleted, because that would erase part of
members' records. To withdraw such a title from circulation, **set its copies
to 0**: it stays in the catalogue, unborrowable, with its history intact.

Every change is recorded with your name against it.

## Managing sections

The **Sections** tab adds, renames and removes the parts of the library. Each
section shows how many books are filed under it.

A section that still holds books cannot be deleted; the message says how many
stand in the way. Move those books to another section first, by editing each
one, and then the section can go.

## Issuing a book at the desk

**Issue a book**, at the top right of the desk, lends a title to a member who
is standing in front of you.

Type into **Member** and the list narrows as you go: only active members
appear, so a suspended account and your own staff account are simply not
offered. Type into **Title** and the same happens, limited to titles with a
copy on the shelf.

Both fields must match something from the list. Typing a name that resembles a
member's but is not one is refused beside the field rather than being sent as
a guess, because the one thing worse than failing to issue a book is issuing
it to the wrong person.

The loan is created in the **member's** name, not yours, with the ordinary
fourteen-day period, and the confirmation says when it is due back. The same
rules apply as when a member borrows for themselves, and a refusal names them:
*Ada Lovelace has 1 overdue item. They must return it before borrowing
anything else.*

## Members

The **Members** tab is the register. Each row shows when the account joined,
how many items it has out, how many are overdue and what it has been charged.
Rows with something overdue are tinted, so the list can be scanned.

Search covers names and email addresses. The filters narrow by role —
members, library staff or everyone — and by whether the account is active or
suspended, and the ordering can put the heaviest borrowers or the largest
charges at the top.

**Open** shows one member's record: their figures, and every loan they have
ever had with its state and fine. It is the quickest answer to "what has this
person got out?".

Two actions sit under that record.

**Suspend account** stops someone borrowing or signing in. It takes effect on
their very next action, not when their session expires, and their history is
kept — nothing about an account is ever deleted. **Restore account** undoes
it. A suspended account is marked in the register.

**Make library staff** promotes a member, and gives them everything described
in this half of the guide, including the ability to suspend other accounts.
**Make an ordinary member** reverses it. Both ask first, and both are recorded.

Two changes are refused. You cannot suspend or demote **your own** account,
which would end your session in the middle of what you were doing; ask another
librarian. And the **last active librarian** cannot be suspended or demoted by
anyone, because the library would then have nobody able to administer it.

## Activity

The **Activity** tab is the record of who did what: every change to the
catalogue, every loan issued or returned, and every change to an account, with
the name of the person who made it and when.

The record is append-only. Nothing on the page can edit or remove an entry,
and an entry outlives the account that made it — if a user is deleted, their
actions remain, attributed to a removed account.

---

## Accessibility

The interface is built to WCAG 2.1 AA:

- Every control is reachable by keyboard, in a sensible order, with a visible
  focus outline.
- A **Skip to content** link appears on the first press of Tab.
- Text meets the 4.5:1 contrast ratio (3:1 for large text) against its
  background.
- Form errors are announced to screen readers and tied to the field they
  describe, not only shown in colour.
- Loading placeholders are hidden from screen readers so they do not read out
  as meaningless text.
- Tables, landmarks and headings are labelled, so a screen reader user can jump
  between regions.
- Images carry alternative text; decorative covers are marked as decorative.

The site works down to a 320-pixel-wide screen. Wide tables scroll sideways
rather than squashing.

## Common questions

**Can I renew a loan?**
Not in this version. Return the book and borrow it again, provided nobody else
has taken the last copy.

**Can I reserve a book that is out?**
No. Reservations are not implemented — the catalogue tells you how many copies
are free, and that is the whole picture.

**I have been signed out.**
Sessions last two hours. Sign in again; nothing is lost.

**Why can I not borrow anything?**
Almost always an overdue book. The message on the catalogue page says which
rule stopped you, and **My loans** shows what is late.

**I returned a book but the fine is still showing.**
That is correct: the fine is a record of what you were charged, and it stays on
the returned loan. What stops growing is the amount accruing.

**A book is in the catalogue with 0 copies.**
It has been withdrawn from circulation but kept on record, usually because
members have borrowed it in the past.

**Can two people borrow the last copy at the same time?**
No. The first request to reach the server gets it; the second is told every
copy is out.
