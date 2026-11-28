-- JANASEVA database migration
-- Run in Supabase SQL Editor. Back up existing data before applying.
create extension if not exists pgcrypto;

alter table public.issues
  add column if not exists department_id uuid,
  add column if not exists sla_due_at timestamptz,
  add column if not exists updated_at timestamptz default now(),
  add column if not exists report_count integer default 1,
  add column if not exists priority_score integer default 0,
  add column if not exists image_url text,
  add column if not exists title text,
  add column if not exists address text,
  add column if not exists severity integer default 50,
  add column if not exists demo boolean default false;

alter table public.issues alter column status set default 'Submitted';

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  ward text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues(id) on delete cascade,
  department_id uuid not null references public.departments(id),
  assigned_by text not null,
  assigned_at timestamptz not null default now()
);

create table if not exists public.complaint_history (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues(id) on delete cascade,
  old_status text,
  new_status text not null,
  actor_username text not null,
  actor_role text not null,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues(id) on delete cascade,
  file_url text not null,
  file_type text,
  uploaded_by text,
  created_at timestamptz not null default now()
);

insert into public.departments(name) values
 ('Roads and Highways'), ('Sanitation'), ('Water Supply'), ('Drainage'),
 ('Street Lighting'), ('Public Works'), ('Other')
on conflict (name) do nothing;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='issues_department_id_fkey') then
    alter table public.issues add constraint issues_department_id_fkey
      foreign key (department_id) references public.departments(id);
  end if;
end $$;

create index if not exists issues_status_idx on public.issues(status);
create index if not exists issues_category_idx on public.issues(category);
create index if not exists issues_created_at_idx on public.issues(created_at desc);
create index if not exists history_issue_id_idx on public.complaint_history(issue_id, created_at);

-- This starter backend uses the Supabase service-role key only on the server.
-- Never expose that key in frontend JavaScript. Enable RLS and do not grant
-- direct anonymous writes. The Express API is the controlled public interface.
alter table public.issues enable row level security;
alter table public.departments enable row level security;
alter table public.assignments enable row level security;
alter table public.complaint_history enable row level security;
alter table public.attachments enable row level security;

drop policy if exists "Public read active departments" on public.departments;
create policy "Public read active departments" on public.departments
  for select to anon, authenticated using (active = true);

-- No anonymous write policies are created. Service-role backend operations bypass RLS.
