-- PROPOSED, NOT APPLIED. On Supabase, tie profiles to auth.users so deleting an auth user
-- removes their data. Skipped automatically on a database without the `auth` schema.
do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (select 1 from pg_constraint where conname = 'user_profiles_auth_user_fk') then
    alter table public.user_profiles
      add constraint user_profiles_auth_user_fk foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
end $$;
