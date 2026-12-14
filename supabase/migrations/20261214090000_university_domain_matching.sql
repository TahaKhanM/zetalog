-- Match the request handler in apps/web/lib/uni.ts. A registered department
-- takes precedence over its parent university, even several labels down.
create function public.university_for_email(address text)
returns uuid
language sql stable strict
set search_path = ''
as $$
  select u.id
  from public.universities u
  cross join lateral unnest(u.domains) as d(host)
  where right('.' || lower(split_part(address, '@', 2)), length(d.host) + 1) = '.' || lower(d.host)
  order by length(d.host) desc, u.slug
  limit 1
$$;

revoke execute on function public.university_for_email(text) from public, anon, authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  university uuid := public.university_for_email(new.email);
begin
  insert into public.profiles (id, university_id, uni_verified_at)
  values (new.id, university, case when university is not null then now() end);
  return new;
end;
$$;

create or replace function public.confirm_uni_verification(
  p_user_id uuid,
  p_code_hash text,
  p_now timestamptz default now()
)
returns table (
  status text,
  university_name text,
  university_slug text,
  attempts_remaining integer
)
language plpgsql security definer
set search_path = ''
as $$
declare
  pending public.uni_verifications%rowtype;
  university public.universities%rowtype;
begin
  select * into pending
  from public.uni_verifications
  where user_id = p_user_id and verified_at is null
  order by created_at desc, id desc
  limit 1 for update;

  if not found then
    status := 'no-pending';
  elsif p_now is null or p_now >= pending.expires_at then
    status := 'expired';
  elsif pending.attempts >= 5 then
    status := 'locked';
    attempts_remaining := 0;
  elsif pending.code_hash is distinct from p_code_hash then
    update public.uni_verifications set attempts = attempts + 1 where id = pending.id;
    status := 'incorrect';
    attempts_remaining := 4 - pending.attempts;
  else
    select * into university from public.universities
    where id = public.university_for_email(pending.email::text);

    if not found then
      status := 'unknown-university';
    else
      begin
        update public.uni_verifications set verified_at = p_now where id = pending.id;
        update public.profiles
        set university_id = university.id, uni_verified_at = p_now
        where id = p_user_id;
        if not found then
          raise exception 'Missing profile for verification';
        end if;
        status := 'ok';
        university_name := university.name;
        university_slug := university.slug;
      exception when unique_violation then
        status := 'alias-conflict';
      end;
    end if;
  end if;
  return next;
end;
$$;
