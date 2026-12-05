-- NagarSetu stores the current JSON data model as one protected row.
-- Only the server's Supabase service role key should access this table.
create table if not exists public.nagarsetu_state (
  id text primary key check (id = 'main'),
  data jsonb not null default '{"users":[],"complaints":[]}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.nagarsetu_state enable row level security;

-- Do not add anon or authenticated policies. The Node server uses the
-- service role key from private environment variables and never exposes it
-- to browser JavaScript.
