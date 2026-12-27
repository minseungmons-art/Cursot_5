-- Plan X Output: Supabase SQL Editor에서 한 번 실행합니다.
-- 기존 rooms, schedules와 독립적이며 재실행해도 방 데이터를 초기화하지 않습니다.
begin;
create schema if not exists pxo_private;
revoke all on schema pxo_private from public, anon, authenticated;

create table if not exists pxo_private.rooms (
  code text primary key,
  verifier bytea not null,
  owner_hash bytea not null,
  title text not null,
  first_day date not null,
  duration integer not null,
  deadline timestamptz,
  roster text[] not null default '{}',
  final_slot integer
);
-- 이전 버전의 네 가지 고정 시간 제한을 교체한다.
alter table pxo_private.rooms drop constraint if exists rooms_duration_check;
alter table pxo_private.rooms add constraint rooms_duration_check check (duration between 1 and 840);

create table if not exists pxo_private.members (
  room_code text references pxo_private.rooms(code) on delete cascade,
  nickname text not null,
  pass_hash bytea not null,
  slots integer[] not null default '{}',
  primary key (room_code,nickname)
);
revoke all on all tables in schema pxo_private from public, anon, authenticated;
alter table pxo_private.rooms enable row level security;
alter table pxo_private.members enable row level security;

-- 기존 0~195는 30분 단위. 새 응답은 10000 + 날짜 번호 × 840 + 09시부터의 분.
create or replace function pxo_private.valid_meeting(i integer, minutes integer)
returns boolean language sql immutable set search_path = '' as $
  select i between 10000 and 15879 and ((i::bigint-10000)%840) % minutes=0
    and ((i::bigint-10000)%840)+minutes<=840
$;
create or replace function public.pxo_room(op text, room_code_in text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r pxo_private.rooms%rowtype;
  who text := btrim(payload->>'name');
  label text := btrim(payload->>'title');
  proof text := payload->>'proof';
  host_hash bytea := sha256(convert_to(payload->>'host','UTF8'));
  member_hash bytea := sha256(convert_to(payload->>'ticket','UTF8'));
  new_host uuid;
  new_ticket uuid;
  is_host boolean;
  names text[];
  selected integer[];
  chosen integer;
  cutoff timestamptz;
begin
  if op = 'ready' then return 'true'::jsonb; end if;
  if room_code_in is null or room_code_in !~ '^px-[0-9a-f]{10}$' then
    raise exception '방 코드를 확인해 주세요.';
  end if;
  if op in ('create','join') and (coalesce(length(who),0) not between 1 and 30
      or coalesce(proof,'') !~ '^[0-9a-f]{64}$') then
    raise exception '이름과 비밀번호를 확인해 주세요.';
  end if;
  if op in ('create','settings') then
    if coalesce(length(label),0) not between 1 and 60 then raise exception '방 제목을 입력해 주세요.'; end if;
    cutoff := nullif(payload->>'deadline','')::timestamptz;
    select coalesce(array_agg(distinct btrim(n)), '{}') into names
      from jsonb_array_elements_text(payload->'roster') as x(n) where btrim(n)<>'';
    if cardinality(names)>100 or exists(select 1 from unnest(names) n where length(n)>30)
      then raise exception '명단은 100명, 이름은 30자까지 입력할 수 있습니다.'; end if;
  end if;
  if op = 'create' then
    new_host := gen_random_uuid();
    insert into pxo_private.rooms(code,verifier,owner_hash,title,first_day,duration,deadline,roster)
      values(room_code_in,sha256(convert_to(proof,'UTF8')),sha256(convert_to(new_host::text,'UTF8')),
        label,(payload->>'start')::date,(payload->>'duration')::int,cutoff,names);
  end if;

  if op = 'read' then
    select * into r from pxo_private.rooms where code=room_code_in;
  else
    select * into r from pxo_private.rooms where code=room_code_in for update;
  end if;
  if r.code is null then raise exception '존재하지 않거나 삭제된 방입니다.'; end if;
  is_host := coalesce(r.owner_hash=host_hash,false);
  if op in ('create','join') then
    if r.verifier<>sha256(convert_to(proof,'UTF8')) then raise exception '비밀번호가 일치하지 않습니다.'; end if;
    new_ticket := gen_random_uuid();
    -- 같은 브라우저에서만 기존 이름의 편집 권한을 다시 사용한다.
    if exists(select 1 from pxo_private.members where room_code=r.code and nickname=who) then
      if not exists(select 1 from pxo_private.members where room_code=r.code and nickname=who and pass_hash=member_hash)
        then raise exception '이미 사용 중인 이름입니다. 이전 브라우저로 접속하거나 다른 이름을 사용해 주세요.'; end if;
      new_ticket := (payload->>'ticket')::uuid;
    else
      if (select count(*) from pxo_private.members where room_code=r.code)>=100 then raise exception '방 정원이 가득 찼습니다.'; end if;
      insert into pxo_private.members(room_code,nickname,pass_hash)
        values(r.code,who,sha256(convert_to(new_ticket::text,'UTF8')));
    end if;
    return jsonb_build_object('ticket',new_ticket,'host',new_host,'title',r.title);
  end if;
  if not exists(select 1 from pxo_private.members where room_code=r.code and nickname=who and pass_hash=member_hash)
    then raise exception '방에 다시 입장해 주세요.'; end if;

  if op='save' then
    if r.final_slot is not null or r.deadline<=clock_timestamp() then raise exception '일정 제출이 마감되었습니다.'; end if;
    select array_agg(distinct s::int order by s::int) into selected
      from jsonb_array_elements_text(payload->'slots') as a(s);
    if selected is null or exists (select 1 from unnest(selected) x where not pxo_private.valid_meeting(x,r.duration)) or array_position(selected,null) is not null
      then raise exception '시간을 다시 선택해 주세요.'; end if;
    update pxo_private.members set slots=selected where room_code=r.code and nickname=who;
  elsif op in ('settings','finalize','reopen','delete') then
    if not is_host then raise exception '방장만 변경할 수 있습니다.'; end if;
    if op='delete' then
      delete from pxo_private.rooms where code=r.code;
      return 'true'::jsonb;
    elsif op='settings' then
      update pxo_private.rooms set title=label,deadline=cutoff,roster=names where code=r.code returning * into r;
    else
      if op='finalize' then
        chosen := (payload->>'slot')::int;
        if chosen is null or not pxo_private.valid_meeting(chosen,r.duration) or not exists(
          select 1 from pxo_private.members m where m.room_code=r.code and
          (chosen=any(m.slots) or m.slots @> array(
            select generate_series((chosen-10000)/30,(chosen-10000+r.duration-1)/30)
          ))
        ) then raise exception '확정할 수 없는 시간입니다. 결과를 다시 확인해 주세요.'; end if;
      end if;
      update pxo_private.rooms set final_slot=chosen where code=r.code returning * into r;
    end if;
  elsif op is distinct from 'read' then raise exception '지원하지 않는 요청입니다.';
  end if;
  return jsonb_build_object('meetingGrid',true,'title',r.title,'start',r.first_day,'duration',r.duration,
    'deadline',r.deadline,'roster',r.roster,'final',r.final_slot,'owner',is_host,
    'members',(select jsonb_agg(jsonb_build_object('name',nickname,'slots',slots) order by nickname)
       from pxo_private.members where room_code=r.code));
end $$;
revoke all on function public.pxo_room(text,text,jsonb) from public;
grant execute on function public.pxo_room(text,text,jsonb) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
