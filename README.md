# NagarSetu

Citizen civic-issue reporting demo with login, complaint reporting and tracking, community support, and an admin dashboard.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm start` in this folder (or double-click `start.bat`).
3. Open `http://localhost:3001`.

Local development stores data in `data/store.json`, which is excluded from Git. The first administrator can be set up at `/admin-setup.html` using the development key `local-admin-setup-key`.

## Free deployment

The free Render service has an ephemeral filesystem, so this app uses Supabase Postgres for persistent user and complaint data when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured. Set both in the Render service environment; the service role key must stay server-side and must never be placed in browser code.

Before deployment, create a free Supabase project and run [supabase/schema.sql](supabase/schema.sql) in its SQL Editor. Copy the project URL and the service role secret into Render's private environment settings. The Render blueprint asks for both values when creating the service. It generates the app signing secret and one-time admin setup key.

Render's free service can spin down when idle, and Supabase may pause a free project after a week of low database activity. Supabase retains data while paused, but the project must be resumed before the website can use it. This free setup is for demos, not critical or production civic-service data.

Once the GitHub repository is pushed, create a Render Blueprint from it. After deployment, use the generated `onrender.com` URL. Open `/admin-setup.html` once with the generated admin setup key to create the first administrator.

## API

- `POST /api/auth/register` and `POST /api/auth/login`
- `GET /api/auth/me`
- `GET /api/complaints` (supports `category`, `status`, and authenticated `mine=true`)
- `POST /api/complaints`, `GET /api/complaints/:id`
- `POST /api/complaints/:id/support`
- `GET /api/admin/summary`, `PATCH /api/complaints/:id` (admin only)
- `POST /api/admin/setup` (one-time, setup-key protected)
