# Motiv

**Document the "why" behind your designs — right where the designs live.**

Motiv is a Figma plugin that helps individual product designers, UX/UI designers, and freelancers record design decisions, capture the reasoning and trade-offs behind them, and attach them directly to the exact Figma frames they affect.

Instead of burying design rationale in scattered docs, chat threads, or sticky notes that quickly get lost, Motiv turns each Figma file into a structured, searchable, private decision log anchored directly to your canvas.

---

## Why Motiv?

Design files show **what** was designed, rarely **why**. Weeks or months later, it is easy to forget:

- Why one layout or interaction pattern was chosen over another
- What alternatives were explored and rejected
- What research, links, or constraints shaped the decision
- Whether an older decision has been revisited or superseded by a newer one

Motiv solves this directly inside Figma with minimal friction:

> **Open Figma → Open Motiv → Select a frame → Document a decision**

---

## Key Features

### 1. File-First, Zero-Setup Workflow
- Automatically detects the currently open Figma document and displays its name as a read-only workspace label (`figma.root.name`).
- No manual project creation, folder setup, or workspace administration required.
- Clean **Figma File → Frames → Design Decisions** hierarchy.
- Dedicated first-decision onboarding screen when opening a Figma file with no recorded decisions yet, transitioning directly to the decisions dashboard once your first decision is saved.

### 2. Frame-Anchored Design Decisions
- Every decision is linked to one or more specific Figma frames (`FRAME`, `COMPONENT`, `COMPONENT_SET`, or `SECTION`) simply by selecting them on the canvas while filling out the form.
- Capture as little or as much context as you need:
  - **Title** (required)
  - **Status** (`Proposed`, `Accepted`, `Revisited`, `Superseded`) & **Date**
  - **Context / Problem**
  - **Decision made**
  - **Rationale**
  - **Alternatives considered** & **Reason for rejection**
  - **Supporting evidence** & up to 10 validated clickable `http`/`https` **Evidence links**
  - **Constraints and trade-offs**
- **Automatic draft persistence:** Unfinished decision drafts are saved per account and Figma file for up to 7 days, so closing the plugin mid-thought never loses your notes.

### 3. Visual Decision Markers on the Figma Canvas
- Saving a decision automatically places a subtle `24 × 24` **Motiv marker** just outside the top-right corner of each linked frame.
- Multiple decisions on the same frame stack neatly side-by-side so every decision has its own clickable marker.
- Markers are placed as sibling annotation nodes on the page rather than inside the frame — keeping your frame layers, Auto-Layout, frame exports, and prototypes untouched.
- Markers follow linked frames live as you move or resize them while Motiv is open, survive frame renames via stable Figma node IDs, re-snap automatically when Motiv is reopened, and are removed automatically when a decision is deleted.
- **Instant read-only inspection:**
  - Selecting a marker while Motiv is open immediately opens a dedicated, strictly **read-only** view of that decision and its associated frame.
  - Selecting a marker while Motiv is closed surfaces Figma's native **"View decision in Motiv"** button in the right-hand Properties sidebar, launching Motiv straight into that exact decision.

### 4. Decision Lifecycle & History
- Track decisions across four statuses: **Proposed**, **Accepted**, **Revisited**, and **Superseded**.
- Moving a decision to **Revisited** or **Superseded** requires a short explanation so the reason for change is always preserved.
- **Supersede workflow:** Mark an older decision as superseded and optionally link it to the newer decision that replaced it (with same-file scoping and cycle prevention). Deleting a replacing decision automatically reverts the older decision to **Revisited**.
- Read-only decision details prevent accidental edits while browsing — editing only happens after explicitly clicking **Edit**.

### 5. Search, Filtering & Frame Navigation
- **Full-text search** powered by PostgreSQL (`tsvector` + GIN index) across your file's decisions.
- Filter by **All frames** or the currently **Selected frame**, filter by decision **status**, and sort newest-first or oldest-first.
- Click any linked frame inside a decision to automatically switch pages, select the node, and scroll/zoom straight to it in Figma.
- If a linked frame is ever deleted in Figma, Motiv preserves the record and clearly marks it as **Node not found** rather than silently discarding history.

### 6. Private Accounts & Secure Authentication
- Every Motiv account has its own strictly isolated private decision log.
- Browser-based device sign-in and sign-up flow with Argon2id password hashing, SHA-256 hashed 30-day sessions, CSRF protection, rate limiting, and password recovery.
- Resilient session restoration that preserves credentials during temporary offline periods and recovers automatically when connectivity returns.

---

## Architecture & Tech Stack

Motiv is built as a **TypeScript** `pnpm` monorepo with three workspaces:

| Workspace | Stack | Responsibility |
|---|---|---|
| `apps/plugin` | Vite, React, TypeScript, `@figma/plugin-typings`, `vite-plugin-singlefile` | Figma plugin main thread (canvas API, markers, selection, navigation, `clientStorage`) and self-contained single-file iframe UI |
| `apps/web` | Next.js (App Router), Prisma, PostgreSQL | REST API (`/api/v1/*`), authentication & password recovery pages, full-text search, rate limiting, and persistence |
| `packages/shared` | TypeScript, Zod | Shared validation schemas, typed UI ↔ main-thread message contracts, error codes, and Figma URL builders |

### Security & Separation of Concerns
- The plugin main thread never touches the network; all API calls run exclusively through a typed HTTP client in the plugin UI using Bearer tokens.
- Every message exchanged between the Figma sandbox and the React UI is validated on both sides with shared Zod discriminated unions.
- Built on Figma's `documentAccess: "dynamic-page"` architecture using async node/page APIs (`getNodeByIdAsync`, `setCurrentPageAsync`, `page.loadAsync`, and active-page `nodechange` listeners).

---

## Local Development

### Prerequisites
- **Node.js 24** (see `.nvmrc`) and **pnpm**
- **PostgreSQL** (local databases for development and integration tests)
- **Figma Desktop** for running the plugin locally

### Setup & Commands

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Run database migrations (from apps/web with DATABASE_URL configured)
pnpm --filter @ddl/web exec prisma migrate deploy

# Start the web backend and auth pages (http://localhost:3000)
pnpm --filter @ddl/web dev

# Build all workspaces (produces apps/plugin/dist/ui.html and apps/plugin/dist/code.js)
pnpm build
```

### Verification Commands

```bash
pnpm typecheck     # TypeScript checks across all workspaces
pnpm lint          # ESLint with zero warnings allowed
pnpm format:check  # Prettier formatting check
pnpm test          # Vitest suites (unit, plugin UI, and real-PostgreSQL integration tests)
```

### Load in Figma Desktop

1. Run `pnpm build` from the repository root.
2. In Figma Desktop, open **Plugins → Development → Import plugin from manifest...**
3. Select `apps/plugin/manifest.json`.
