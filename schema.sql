-- KaziMatch initial database schema (Supabase SQL Editor)
-- Run this once in a new Supabase project. Review all RLS policies before launch.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  county text not null default '',
  preferred_roles text[] not null default '{}',
  preferred_locations text[] not null default '{}',
  cv_path text,
  cv_profile jsonb,
  cv_scanned_at timestamptz,
  premium_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  company text not null default 'Employer not stated',
  location text not null default '',
  county text not null default '',
  category text not null default '',
  description text not null default '',
  employment_type text not null default '',
  salary_min numeric,
  salary_max numeric,
  currency text not null default 'KES',
  source_name text not null default '',
  source_url text not null unique,
  application_url text not null,
  published_at timestamptz,
  opens_at timestamptz,
  deadline timestamptz,
  status text not null default 'open' check (status in ('open','upcoming','closed')),
  is_verified boolean not null default false,
  published boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_status_idx on public.jobs(status);
create index if not exists jobs_county_idx on public.jobs(county);
create index if not exists jobs_created_at_idx on public.jobs(created_at desc);

create table if not exists public.job_matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  fit_score integer not null check (fit_score between 0 and 100),
  rationale text not null default '',
  missing_skills text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint job_matches_user_job_key unique(user_id, job_id)
);
create index if not exists job_matches_user_score_idx on public.job_matches(user_id, fit_score desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notifications_user_job_kind_key unique(user_id, job_id, kind)
);
create index if not exists notifications_user_created_idx on public.notifications(user_id, created_at desc);

-- Contact details are private and are only returned by the server to active Plus members.
create table if not exists public.connections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  organization text not null default '',
  role text not null default '',
  county text not null default '',
  industry text not null default '',
  description text not null default '',
  contact_name text,
  contact_email text,
  contact_phone text,
  linkedin_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.billing (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  api_ref text not null unique,
  provider_checkout_id text,
  provider_invoice_id text,
  expected_amount numeric(12,2) not null,
  currency text not null,
  status text not null default 'pending' check (status in ('pending','paid','failed','review')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

-- Profiles: account owners may see their own profile and edit only ordinary profile fields.
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant insert (user_id, first_name, last_name, county, preferred_roles, preferred_locations) on public.profiles to authenticated;
grant update (first_name, last_name, county, preferred_roles, preferred_locations, updated_at) on public.profiles to authenticated;
drop policy if exists "Members read own profile" on public.profiles;
create policy "Members read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Members create own profile" on public.profiles;
create policy "Members create own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Members edit own profile" on public.profiles;
create policy "Members edit own profile" on public.profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Public job information is readable; all publishing happens through protected server routes.
alter table public.jobs enable row level security;
revoke all on public.jobs from anon, authenticated;
grant select on public.jobs to anon, authenticated;
drop policy if exists "Anyone can read published jobs" on public.jobs;
create policy "Anyone can read published jobs" on public.jobs for select to anon, authenticated using (published = true);

-- A member may read only their own matches; server functions create and refresh them.
alter table public.job_matches enable row level security;
revoke all on public.job_matches from anon, authenticated;
grant select on public.job_matches to authenticated;
drop policy if exists "Members read own matches" on public.job_matches;
create policy "Members read own matches" on public.job_matches for select to authenticated using ((select auth.uid()) = user_id);

-- Members may read their alerts and mark only their own alerts as read.
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
drop policy if exists "Members read own notifications" on public.notifications;
create policy "Members read own notifications" on public.notifications for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Members update own notifications" on public.notifications;
create policy "Members update own notifications" on public.notifications for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- No direct browser access to connections or billing. Service-role API functions enforce access.
alter table public.connections enable row level security;
revoke all on public.connections from anon, authenticated;
alter table public.billing enable row level security;
revoke all on public.billing from anon, authenticated;

-- Private CV bucket. Each user's objects must be stored under a first-level folder named with their auth UID.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cvs', 'cvs', false, 10485760, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'application/rtf'
])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Members upload own CVs" on storage.objects;
create policy "Members upload own CVs" on storage.objects for insert to authenticated
with check (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Members read own CVs" on storage.objects;
create policy "Members read own CVs" on storage.objects for select to authenticated
using (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Members delete own CVs" on storage.objects;
create policy "Members delete own CVs" on storage.objects for delete to authenticated
using (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- OPTIONAL: Add vetted contacts after you have permission to publish their contact details.
-- insert into public.connections (name, organization, role, county, industry, description, contact_email, is_active)
-- values ('Example recruiter', 'Example employer', 'Talent acquisition', 'Nairobi', 'Technology', 'Illustrative only; replace with a real approved contact.', 'recruiter@example.com', false);

-- Atomically activate a 30-day Premium period only once per verified payment.
-- The function is callable only by the server's Supabase service-role client.
create or replace function public.activate_premium_for_payment(
  p_api_ref text,
  p_invoice_id text,
  p_amount numeric,
  p_currency text
)
returns table(result text, premium_until timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  bill public.billing%rowtype;
  expiry timestamptz;
begin
  select * into bill from public.billing where api_ref = p_api_ref for update;
  if not found then
    raise exception 'Billing reference not found';
  end if;
  if bill.status = 'paid' then
    select profiles.premium_until into expiry from public.profiles where user_id = bill.user_id;
    return query select 'already_paid'::text, expiry;
    return;
  end if;
  if upper(bill.currency) <> upper(p_currency) or bill.expected_amount <> p_amount then
    update public.billing set status = 'review', provider_invoice_id = p_invoice_id where id = bill.id;
    return query select 'mismatch'::text, null::timestamptz;
    return;
  end if;
  insert into public.profiles as prof (user_id, premium_until, updated_at)
  values (bill.user_id, now() + interval '30 days', now())
  on conflict (user_id) do update
    set premium_until = greatest(coalesce(prof.premium_until, now()), now()) + interval '30 days',
        updated_at = now();
  update public.billing set status = 'paid', provider_invoice_id = p_invoice_id, paid_at = now() where id = bill.id;
  select profiles.premium_until into expiry from public.profiles where user_id = bill.user_id;
  return query select 'activated'::text, expiry;
end;
$$;
revoke all on function public.activate_premium_for_payment(text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.activate_premium_for_payment(text, text, numeric, text) to service_role;
