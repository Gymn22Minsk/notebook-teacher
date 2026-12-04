-- Private Storage bucket for the diary.
-- Convention: diary files are not public. The client may read them only
-- through createSignedUrl. Object path is always '<document_id>/<filename>'.
-- Bucket 'documents' stays public and is not modified; it is only for notebook attachments.

insert into storage.buckets (id, name, public)
values ('diary', 'diary', false)
on conflict (id) do update
set public = false
where storage.buckets.id = 'diary';

do $$
begin
    if not exists (
        select 1 from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
          and policyname = 'diary_select_admin_or_assignee'
    ) then
        create policy diary_select_admin_or_assignee
            on storage.objects
            for select
            to authenticated
            using (
                bucket_id = 'diary'
                and (
                    public.is_admin()
                    or exists (
                        select 1
                        from public.document_assignments a
                        where a.user_id = auth.uid()
                          and a.document_id::text = split_part(name, '/', 1)
                    )
                )
            );
    end if;

    if not exists (
        select 1 from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
          and policyname = 'diary_insert_admin'
    ) then
        create policy diary_insert_admin
            on storage.objects
            for insert
            to authenticated
            with check (
                bucket_id = 'diary'
                and public.is_admin()
            );
    end if;

    if not exists (
        select 1 from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
          and policyname = 'diary_update_admin'
    ) then
        create policy diary_update_admin
            on storage.objects
            for update
            to authenticated
            using (
                bucket_id = 'diary'
                and public.is_admin()
            )
            with check (
                bucket_id = 'diary'
                and public.is_admin()
            );
    end if;

    if not exists (
        select 1 from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
          and policyname = 'diary_delete_admin'
    ) then
        create policy diary_delete_admin
            on storage.objects
            for delete
            to authenticated
            using (
                bucket_id = 'diary'
                and public.is_admin()
            );
    end if;
end $$;
