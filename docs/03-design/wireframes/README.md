# Prototype — UnitKeeper

`index.html` is a **medium-fidelity, clickable prototype** for design approval. Open it in a browser;
it loads IBM Plex Sans / IBM Plex Mono from Google Fonts and the lucide icon set (pinned 0.460.0) from
a CDN, so it needs an internet connection the first time. The real app bundles these files instead.

**Controls (top bar):** language EN / 中文 · role Agent (Tan) / Admin (Wong) · device Phone / Desktop ·
theme System / Light / Dark · jump to any screen.

## Design direction

| | |
|---|---|
| Product | A private, bilingual app that helps a Malaysian landlord and their agents chase rent on time, keep each unit's agreement and photos at hand, and run viewings |
| Character | Orderly, dependable, a little warm |
| World | The management office: the rent ledger book, stamped dates, a paper tenancy agreement |
| Moments | **Rent ledger strip** (one cell per month of the tenancy: paid, due, overdue, upcoming) and the **agreement on paper** |
| Signature | The **due-day stamp**: a small tile showing the anchor day (15, 22, 31) wherever a rent due date appears |

Tokens: **palette C, stone and terracotta** (chosen 2026-11-20, replacing graphite and teal) — sand
neutrals, a terracotta accent for primary actions and highlights (like shophouse roof tiles), green for
paid, amber for due, crimson for overdue, rose-red for the assigned person and blue for the attending
person on viewings (always with a text label). Every text colour meets WCAG AA (4.5:1) on page, card and
raised surfaces in light and dark. IBM Plex Sans for the interface and IBM Plex Mono for amounts and
dates, 4 px spacing grid, one easing curve.

Logo: the **house key** tile ([brand/](../brand/README.md)) in the sidebar, the phone header on Home, the
login and 2FA screens, and as the browser-tab icon. It takes the theme accent, so it follows light and dark.

| Role | Light | Dark |
|---|---|---|
| Page / card / raised | `#f5f1eb` / `#fffdfa` / `#efe8de` | `#16120f` / `#1f1915` / `#2a221c` |
| Text / secondary / muted | `#221a14` / `#62564b` / `#6b5f54` | `#f1e8de` / `#b0a395` / `#95887b` |
| Accent (terracotta) / text on accent | `#b4532a` / `#ffffff` | `#e0895f` / `#2a1206` |
| Paid / due / overdue | `#3f6b41` / `#8a5208` / `#b91c1c` | `#86b886` / `#e7b45a` / `#f26b6b` |
| Assigned / attending | `#be123c` / `#1d4ed8` | `#fb7185` / `#7aa7ff` |

**Data toggle (bottom of the page, prototype-only):** *Demo data* · *Worst case* · *Empty*. The worst
case swaps in realistic Malaysian extremes (long Malay and Tamil names, a 24-month tenancy with a part
payment, 128 days overdue, RM 18,750 rent, a viewing at 23:45, a 4-hour viewing). The choice is kept in
the URL (`?data=worst`) so a reload keeps it. It stays in the prototype as a regression check; the real
app never ships it.

## Things to try

- *Screen → login* — a guided two-step sign-in (option C): a *Sign in → Verify* stepper, and a guide that
  shows which authenticator entry to use (a side panel with a drawn authenticator phone on desktop, a hint
  card on phone). Sign in for real: leave fields empty, type `wrong` as the password, show/hide the
  password, switch EN / 中文. On the 2FA step, type or paste six digits (`000000` shows the error), try a
  recovery code, and watch the rings count down to the next code.
- *Units* (Admin) — *Add property* (name, address, optional postcode and city, Malaysian state) then
  *Add unit* into it; a new property with no units shows its own empty state.
- As Agent Tan, open a unit: there is no agreement section and the ID stays masked; the scanner and
  agreement upload are Admin-only (CR-004).
- *Units* — filter by property and status; *Change status*, *Show* the full ID, *Open* the agreement,
  *Upload PDF* (opens a real file picker), and tap any month in the rent ledger for its details.
- *Search* — results update as you type, across units, renters and prospects.
- *Calendar* — Month, Week and List views. *Notifications* — tap to open and mark read.
- *Viewings → New viewing* — saving without a prospect shows the error; a valid one is added to the list.
- *Units → B-12-3* — the rent ledger shows March overdue. *Record payment* with more than RM 1,800 to
  see the confirmation, then confirm: the March cell turns paid.
- *Units → B-08-1 → New tenancy* — set the start date to 31/01/2027 and watch the due-day stamps clamp
  (31 Jan → 28 Feb → 31 Mar → 30 Apr), the same rule as FR-RENT-002.
- *B-12-3 → Scan* — capture, retake, adjust corners, reorder, delete, then create the PDF.
- *Calendar* — tap a day to see its agenda; on desktop the events show inside the grid.
- *Viewings* as Agent Tan → 16:30 C-05-1: you are the **substitute** (Lim assigned, Tan attending) and
  see the limited-access note.
- As Admin, open a viewing → *Hand over* → pick someone.
- Switch role to Agent: admin-only screens and unassigned units disappear.

## Figma

Figma files can't be created from this repository. To bring the screens into Figma for annotation,
serve this folder locally and import the page with an HTML-to-Figma plugin (for example
*html.to.design*; check its current free-tier limits), or screenshot each screen at 390 px and 1280 px.
The HTML file stays the source of truth because it is versioned in git and shows both languages live.

---

Visual pass made with **unslop** by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0.
