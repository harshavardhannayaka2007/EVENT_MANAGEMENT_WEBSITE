# EventFlow

EventFlow is a campus event management application for discovering events, handling registrations, coordinating volunteers, and giving campus teams tools to manage events and attendance.

**Production site:** [https://eventflow-henna-five.vercel.app](https://eventflow-henna-five.vercel.app)

## Features and roles

- **Members:** browse event listings and details, manage their registrations, and access member features such as event passes and certificates when available.
- **Organizers:** manage events and coordinate event operations.
- **Volunteers:** view assigned volunteer work and attendance-related information.
- **Admins and Super Admins:** use role-restricted dashboards and administrative tools.
- Event dashboards and analytics, QR pass generation and scanning, attendance workflows, announcements, and account recovery.

The application uses assigned Supabase roles and database access policies. Public registration is for Member accounts; elevated roles are not self-assigned through signup.

## Technology

- Vite and native JavaScript ES modules
- Supabase Auth and Postgres client (`@supabase/supabase-js`)
- Chart.js for analytics visualizations
- `html5-qrcode` and `qrcode` for QR workflows
- Node.js test runner for the existing automated tests

## Requirements

- Node.js 20 or newer
- npm
- A Supabase project configured for this application

## Installation

```sh
npm install
```

Create a local `.env` file with the required Vite variables. Use the Supabase project URL and its browser-safe publishable/anon key:

```text
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

These variables are embedded in the client build and are not private credentials. Never put a Supabase service-role key, database password, or other secret in a `VITE_` variable or browser code. Keep `.env` files out of Git. Database access must continue to be protected by the configured Supabase policies.

## Local development

```sh
npm run dev
```

Open the local URL printed by Vite. Do not open `index.html` directly from the filesystem.

Run automated tests and create a production build with:

```sh
npm test
npm run build
```

The generated production files are written to `dist/`. To preview a local production build, run `npm run preview` after building.

## Repository layout

- `src/` — Vite application entry point
- `assets/` — application JavaScript and styles
- `database/` — database documentation, migrations, and read-only inventory SQL
- `tests/` — automated tests
- `index.html`, `vite.config.js`, `package.json`, and `package-lock.json` — application and build configuration

Review [database/README.md](database/README.md) before any database operation. It documents the authoritative migration and the historical SQL drafts; do not apply the historical drafts. This repository does not include production environment values or credentials.
