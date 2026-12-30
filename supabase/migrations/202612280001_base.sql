-- Esquema no publicado por la Data API de Supabase. No establecer secretos aquí.
create schema gema;
revoke all on schema gema from public;
create table gema.accounts(
 id uuid primary key, email text not null, display_name text not null, suspended boolean not null default false,
 created_at timestamptz not null default now(), last_seen_at timestamptz not null default now()
);
create unique index accounts_verified_email on gema.accounts(lower(email));
create table gema.administrators(
 account_id uuid primary key references gema.accounts(id),
 enabled boolean not null default true,
 created_at timestamptz not null default now()
);
create table gema.businesses(
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(btrim(name)) between 1 and 120),
 status text not null default 'active' check(status in ('active','suspended')),
 owner_id uuid not null references gema.accounts(id), created_at timestamptz not null default now()
);
create table gema.entitlements(
 business_id uuid primary key references gema.businesses(id),
 state text not null check(state in ('active','trial','suspended')),
 plan text not null check(plan in ('free','pro')),
 device_limit int not null check(device_limit between 1 and 10000),
 expires_at timestamptz,
 updated_at timestamptz not null default now()
);
create table gema.roles(
 business_id uuid not null references gema.businesses(id),
 key text not null check(key ~ '^[a-z][a-z0-9_]{1,40}$'),
 name text not null check(length(btrim(name)) between 1 and 80),
 permissions text[] not null default '{}',
 primary key(business_id,key),
 check(permissions <@ ARRAY['categories.read','categories.write','members.read','members.write','roles.write','devices.write','business.write']::text[]),
 check(not ('categories.write'=any(permissions)) or 'categories.read'=any(permissions))
);
create table gema.memberships(
 id uuid primary key default gen_random_uuid(), business_id uuid not null references gema.businesses(id),
 account_id uuid references gema.accounts(id), email text not null check(email=lower(btrim(email))),
 role_key text not null, status text not null check(status in ('invited','active','revoked')),
 security_version int not null default 1,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key (business_id, role_key) references gema.roles(business_id,key),
 unique(business_id,id),
 check(status<>'active' or account_id is not null)
);
create unique index memberships_one_owner on gema.memberships(business_id) where role_key='owner' and status='active';
create unique index memberships_email on gema.memberships(business_id,email) where status <> 'revoked';
create unique index memberships_account on gema.memberships(account_id,business_id) where status='active';
create table gema.devices(
 business_id uuid not null references gema.businesses(id),
 installation_id uuid not null, label text not null, platform text not null,
 registered_by uuid not null references gema.accounts(id),
 registered_at timestamptz not null default now(), revoked_at timestamptz,
 primary key(business_id,installation_id)
);
create table gema.pins(
 membership_id uuid primary key references gema.memberships(id),
 digest bytea not null, salt bytea not null,
 failures smallint not null default 0 check(failures between 0 and 4),
 locked_until timestamptz, updated_at timestamptz not null default now()
);
create table gema.audit(
 id uuid primary key default gen_random_uuid(), actor_id uuid not null references gema.accounts(id),
 business_id uuid references gema.businesses(id), action text not null, resource_id uuid not null,
 created_at timestamptz not null default now()
);
create index audit_business_time on gema.audit(business_id, created_at desc);
create table gema.receipts(
 business_id uuid not null, membership_id uuid not null, mutation_id uuid not null,
 category_id uuid not null, payload jsonb not null, recorded_at timestamptz not null default now(),
 primary key(business_id,membership_id,mutation_id),
 foreign key(business_id,membership_id) references gema.memberships(business_id,id)
);
create table public.categories(
 id uuid primary key, business_id uuid not null references gema.businesses(id),
 name text not null check(btrim(name)<>''), description text,
 is_active integer not null default 1 check(is_active in (0,1)),
 deleted integer not null default 0 check(deleted in (0,1)),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(business_id,id)
);
create index categories_business_name on public.categories(business_id,name,id) where deleted=0;
-- El rol de replicación se configura por separado. Ningún cliente PostgREST recibe acceso.
alter table public.categories enable row level security;
revoke all on public.categories from public;
alter table public.categories replica identity full;
create publication powersync for table public.categories;