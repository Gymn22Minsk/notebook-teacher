-- Notebook (Firestore → Postgres) + planner.
-- Idempotent: CREATE TABLE IF NOT EXISTS, policies only if missing.
-- Bucket "documents" is not touched.

-- ---------------------------------------------------------------------------
-- A. Shared notebook (public site)
-- ---------------------------------------------------------------------------

create table if not exists public.notebook_files (
    name text primary key,
    storage_name text,
    url text,
    file_type text,
    section_id text,
    subfolder_id text,
    size bigint,
    sort_order integer,
    uploaded_at timestamptz
);

create table if not exists public.notebook_folders (
    id text primary key,
    name text,
    section_id text,
    sort_order integer
);

create table if not exists public.notebook_page_content (
    id text primary key,
    pages jsonb,
    content_version text,
    updated_at timestamptz
);

-- ---------------------------------------------------------------------------
-- B. Planner
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text,
    role text not null default 'teacher'
        check (role in ('admin', 'teacher', 'homeroom_teacher')),
    subject text,
    created_at timestamptz not null default now()
);

create table if not exists public.documents_meta (
    id uuid primary key default gen_random_uuid(),
    title text,
    description text,
    category text,
    storage_path text,
    author_id uuid references public.profiles (id) on delete set null,
    kind text check (kind in ('info', 'mandatory')),
    deadline timestamptz,
    status text not null default 'active',
    created_at timestamptz not null default now()
);

create table if not exists public.document_assignments (
    id uuid primary key default gen_random_uuid(),
    document_id uuid not null references public.documents_meta (id) on delete cascade,
    user_id uuid not null references public.profiles (id) on delete cascade,
    unique (document_id, user_id)
);

create table if not exists public.document_reads (
    id uuid primary key default gen_random_uuid(),
    document_id uuid not null references public.documents_meta (id) on delete cascade,
    user_id uuid not null references public.profiles (id) on delete cascade,
    progress integer not null default 0 check (progress between 0 and 100),
    opened_at timestamptz,
    confirmed_at timestamptz,
    unique (document_id, user_id)
);

create table if not exists public.notes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    title text,
    body text,
    pinned boolean not null default false,
    updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    text text,
    due_date date,
    done boolean not null default false,
    created_at timestamptz not null default now()
);

create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    type text,
    payload jsonb,
    read boolean not null default false,
    created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helpers and triggers
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.profiles
        where id = auth.uid()
          and role = 'admin'
    );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, full_name, role)
    values (
        new.id,
        coalesce(new.raw_user_meta_data ->> 'full_name', ''),
        'teacher'
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row
    execute function public.handle_new_user();

create or replace function public.notify_document_assigned()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.notifications (user_id, type, payload)
    values (
        new.user_id,
        'document_assigned',
        jsonb_build_object(
            'document_id', new.document_id,
            'assignment_id', new.id
        )
    );
    return new;
end;
$$;

drop trigger if exists on_document_assigned on public.document_assignments;
create trigger on_document_assigned
    after insert on public.document_assignments
    for each row
    execute function public.notify_document_assigned();

-- ---------------------------------------------------------------------------
-- C. RLS
-- ---------------------------------------------------------------------------

alter table public.notebook_files enable row level security;
alter table public.notebook_folders enable row level security;
alter table public.notebook_page_content enable row level security;
alter table public.profiles enable row level security;
alter table public.documents_meta enable row level security;
alter table public.document_assignments enable row level security;
alter table public.document_reads enable row level security;
alter table public.notes enable row level security;
alter table public.tasks enable row level security;
alter table public.notifications enable row level security;

grant select on public.notebook_files, public.notebook_folders, public.notebook_page_content
    to anon, authenticated;
grant insert, update, delete on public.notebook_files, public.notebook_folders, public.notebook_page_content
    to authenticated;

grant select, insert, update, delete on
    public.profiles,
    public.documents_meta,
    public.document_assignments,
    public.document_reads,
    public.notes,
    public.tasks,
    public.notifications
    to authenticated;

do $$
begin
    -- notebook: public read, admin write
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_files' and policyname = 'notebook_files_select_public') then
        create policy notebook_files_select_public on public.notebook_files
            for select to anon, authenticated using (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_files' and policyname = 'notebook_files_write_admin') then
        create policy notebook_files_write_admin on public.notebook_files
            for all to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_folders' and policyname = 'notebook_folders_select_public') then
        create policy notebook_folders_select_public on public.notebook_folders
            for select to anon, authenticated using (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_folders' and policyname = 'notebook_folders_write_admin') then
        create policy notebook_folders_write_admin on public.notebook_folders
            for all to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_page_content' and policyname = 'notebook_page_content_select_public') then
        create policy notebook_page_content_select_public on public.notebook_page_content
            for select to anon, authenticated using (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notebook_page_content' and policyname = 'notebook_page_content_write_admin') then
        create policy notebook_page_content_write_admin on public.notebook_page_content
            for all to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    -- profiles: owner and admin read; admin updates roles
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_owner_admin') then
        create policy profiles_select_owner_admin on public.profiles
            for select to authenticated
            using (id = auth.uid() or public.is_admin());
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_update_admin') then
        create policy profiles_update_admin on public.profiles
            for update to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    -- documents_meta: assignees and admin read; admin writes.
    -- Assignees must also be able to see their own assignment rows,
    -- otherwise the EXISTS check below is hidden by RLS.
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'documents_meta' and policyname = 'documents_meta_select_assignee_admin') then
        create policy documents_meta_select_assignee_admin on public.documents_meta
            for select to authenticated
            using (
                public.is_admin()
                or exists (
                    select 1
                    from public.document_assignments a
                    where a.document_id = documents_meta.id
                      and a.user_id = auth.uid()
                )
            );
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'documents_meta' and policyname = 'documents_meta_write_admin') then
        create policy documents_meta_write_admin on public.documents_meta
            for all to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'document_assignments' and policyname = 'document_assignments_select_own_admin') then
        create policy document_assignments_select_own_admin on public.document_assignments
            for select to authenticated
            using (user_id = auth.uid() or public.is_admin());
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'document_assignments' and policyname = 'document_assignments_write_admin') then
        create policy document_assignments_write_admin on public.document_assignments
            for all to authenticated
            using (public.is_admin())
            with check (public.is_admin());
    end if;

    -- document_reads: owner writes own row; admin reads everything
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'document_reads' and policyname = 'document_reads_select_own_admin') then
        create policy document_reads_select_own_admin on public.document_reads
            for select to authenticated
            using (user_id = auth.uid() or public.is_admin());
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'document_reads' and policyname = 'document_reads_insert_own') then
        create policy document_reads_insert_own on public.document_reads
            for insert to authenticated
            with check (user_id = auth.uid());
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'document_reads' and policyname = 'document_reads_update_own') then
        create policy document_reads_update_own on public.document_reads
            for update to authenticated
            using (user_id = auth.uid())
            with check (user_id = auth.uid());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notes' and policyname = 'notes_owner_all') then
        create policy notes_owner_all on public.notes
            for all to authenticated
            using (user_id = auth.uid())
            with check (user_id = auth.uid());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tasks' and policyname = 'tasks_owner_all') then
        create policy tasks_owner_all on public.tasks
            for all to authenticated
            using (user_id = auth.uid())
            with check (user_id = auth.uid());
    end if;

    -- notifications: owner reads and marks read. Inserts come from the trigger.
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and policyname = 'notifications_select_own') then
        create policy notifications_select_own on public.notifications
            for select to authenticated
            using (user_id = auth.uid());
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and policyname = 'notifications_update_own') then
        create policy notifications_update_own on public.notifications
            for update to authenticated
            using (user_id = auth.uid())
            with check (user_id = auth.uid());
    end if;
end $$;
