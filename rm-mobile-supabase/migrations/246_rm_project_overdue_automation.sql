begin;
set local lock_timeout='5s';

create table rm_private.project_overdue_runs (
 business_day date primary key,
 started_at timestamptz not null,
 completed_at timestamptz,
 batch_count integer not null default 0,
 updated_count bigint not null default 0
);
create table rm_private.project_overdue_events (
 project_id uuid not null,
 business_day date not null references rm_private.project_overdue_runs(business_day),
 workshop_id uuid not null references rm_private.workshop_references(id),
 previous_status public.rm_status_pcp_enum not null check(previous_status in ('pendente','para_execu__o')),
 new_status public.rm_status_pcp_enum not null default 'atrasado' check(new_status='atrasado'),
 contract_deadline timestamptz not null check(isfinite(contract_deadline)),
 occurred_at timestamptz not null,
 actor text not null default 'system_automation' check(actor='system_automation'),
 primary key(project_id,business_day)
);
-- No FK to the project root: history stays intact if the project is deleted.
alter table rm_private.project_overdue_runs enable row level security;
alter table rm_private.project_overdue_events enable row level security;
revoke all on rm_private.project_overdue_runs,rm_private.project_overdue_events from public,anon,authenticated,service_role;

create index rm_project_overdue_due on public.rm_projetos(data_contratual,id)
 where status_pcp in ('pendente','para_execu__o') and data_real_de_entrega is null and isfinite(data_contratual);

-- The public worker entry point always supplies the database clock.
create function rm_private.run_project_overdue_v1(p_now timestamptz,p_limit integer)
returns jsonb language plpgsql set search_path='' as $$
declare
 local_now timestamp := p_now at time zone 'America/Sao_Paulo';
 business_date date := local_now::date;
 day_boundary timestamptz := business_date::timestamp at time zone 'America/Sao_Paulo';
 next_window timestamptz := ((business_date+1)::timestamp + interval '5 minutes') at time zone 'America/Sao_Paulo';
 result text;
 affected integer := 0;
 daily_total bigint := 0;
 next_poll timestamptz;
begin
 if p_now is null or not isfinite(p_now) or p_limit is null or p_limit not between 1 and 500 then
  raise exception 'Parâmetros internos inválidos para o processamento de prazos.' using errcode='22023';
 end if;
 if local_now::time < time '00:05' then
  result := 'waiting';
  next_poll := (business_date::timestamp + interval '5 minutes') at time zone 'America/Sao_Paulo';
 elsif not pg_try_advisory_xact_lock(hashtextextended('em.project_overdue.daily',0)) then
  result := 'busy';
  next_poll := p_now + interval '1 minute';
 else
  insert into rm_private.project_overdue_runs(business_day,started_at)
  values (business_date,p_now) on conflict do nothing;
  select updated_count into daily_total from rm_private.project_overdue_runs
   where business_day=business_date and completed_at is not null;
  if found then
   result := 'already_completed';
   next_poll := next_window;
  else
   with candidates as materialized (
    select p.id,o.workshop_id,p.status_pcp,p.data_contratual
    from public.rm_projetos p join rm_private.workshop_project_ownership o on o.id=p.id
    where p.status_pcp in ('pendente','para_execu__o') and p.data_real_de_entrega is null
     and isfinite(p.data_contratual) and p.data_contratual < day_boundary
     and not exists(select 1 from rm_private.project_overdue_events e where e.project_id=p.id and e.business_day=business_date)
    order by p.data_contratual,p.id limit p_limit for update of p skip locked
   ), changed as (
    update public.rm_projetos p set status_pcp='atrasado',updated_at=p_now
    from candidates c where p.id=c.id
    returning p.id,c.workshop_id,c.status_pcp,c.data_contratual,p.status_pcp as new_status
   )
   insert into rm_private.project_overdue_events(project_id,business_day,workshop_id,previous_status,new_status,contract_deadline,occurred_at)
   select id,business_date,workshop_id,status_pcp,new_status,data_contratual,p_now from changed;
   get diagnostics affected = row_count;

   -- A candidate locked by a manual edit is still visible to this read. Keep
   -- the day open and re-evaluate that project after the user's commit.
   if exists(
    select 1 from public.rm_projetos p join rm_private.workshop_project_ownership o on o.id=p.id
    where p.status_pcp in ('pendente','para_execu__o') and p.data_real_de_entrega is null
     and isfinite(p.data_contratual) and p.data_contratual < day_boundary
     and not exists(select 1 from rm_private.project_overdue_events e where e.project_id=p.id and e.business_day=business_date)
   ) then
    result := 'pending';
    next_poll := p_now + interval '15 seconds';
   else
    result := 'completed';
    next_poll := next_window;
   end if;
   update rm_private.project_overdue_runs
   set updated_count=updated_count+affected,batch_count=batch_count+1,
    completed_at=case when result='completed' then p_now end
   where business_day=business_date returning updated_count into daily_total;
  end if;
 end if;
 return jsonb_build_object('state',result,'business_day',business_date,'updated',affected,
  'total_updated',daily_total,'next_poll_at',next_poll);
end $$;
revoke all on function rm_private.run_project_overdue_v1(timestamptz,integer) from public,anon,authenticated,service_role;

create function public.rm_process_project_overdue_v1()
returns jsonb language sql security definer set search_path='' set lock_timeout='3s' as $$
 select rm_private.run_project_overdue_v1(clock_timestamp(),200);
$$;
revoke all on function public.rm_process_project_overdue_v1() from public,anon,authenticated,service_role;
grant execute on function public.rm_process_project_overdue_v1() to service_role;

create function rm_private.project_overdue_audit_events_v1(p_project uuid,p_kind text,p_office uuid)
returns table(event_id text,topic text,action text,entity_id uuid,celula_id uuid,celula_projeto_id uuid,
 actor_id uuid,occurred_at timestamptz,source text,prior_evidence boolean,changes jsonb,reason text)
language sql stable set search_path='' as $$
 select 'project-overdue:'||e.project_id||':'||e.business_day,'project','project_became_overdue',
  e.project_id,null::uuid,null::uuid,null::uuid,e.occurred_at,'automation',true,
  jsonb_build_array(jsonb_build_object('field','status_pcp','before',e.previous_status,'after',e.new_status)),
  'Prazo contratual vencido em '||to_char(e.contract_deadline at time zone 'America/Sao_Paulo','DD/MM/YYYY')||'.'
 from rm_private.project_overdue_events e
 where p_kind='operations' and e.project_id=p_project and (p_office is null or e.workshop_id=p_office);
$$;
revoke all on function rm_private.project_overdue_audit_events_v1(uuid,text,uuid) from public,anon,authenticated,service_role;

-- Extend the existing audit and workshop projections in place. Keep their
-- current scopes, pagination, signatures, and privileges.
do $projections$
declare
 target regprocedure;
 definition text;
 event_marker constant text := ') select ''audit:''';
 actor_marker constant text := '''actor_name'',u.nome,';
 twin_marker constant text := '''executando_com_garantia''';
 twin_following text;
 office_argument text;
begin
 foreach target in array array[
  'rm_private.project_audit_events_v1(uuid,text,text[])'::regprocedure,
  'rm_private.workshop_project_audit_events_v1(uuid,uuid,text,text[])'::regprocedure
 ] loop
  definition:=pg_get_functiondef(target);
  if cardinality(string_to_array(definition,event_marker))<>2 then raise exception 'Contrato de eventos do projeto divergente'; end if;
  office_argument:=case when strpos(definition,'p_office uuid')>0 then 'p_office' else 'null::uuid' end;
  execute replace(definition,event_marker,
   ' union all select * from rm_private.project_overdue_audit_events_v1(p_project_id,p_kind,'||office_argument||') '||event_marker);
 end loop;
 foreach target in array array[
  'public.rm_web_project_audit_v1(uuid,text,integer,text[])'::regprocedure,
  'rm_private.workshop_project_audit_v1(uuid,uuid,text,integer,text[])'::regprocedure
 ] loop
  definition:=pg_get_functiondef(target);
  if cardinality(string_to_array(definition,actor_marker))<>2 then raise exception 'Contrato de autoria da auditoria divergente'; end if;
  execute replace(definition,actor_marker,'''actor_name'',case when e.source=''automation'' then ''Automação do sistema'' else u.nome end,');
 end loop;
 foreach target in array array[
  'public.rm_web_workshop_snapshot_v1()'::regprocedure,
  'rm_private.workshop_twin_snapshot_v1(uuid)'::regprocedure
 ] loop
  definition:=pg_get_functiondef(target);
  if cardinality(string_to_array(definition,twin_marker))<>2 then raise exception 'Contrato de status do gêmeo digital divergente'; end if;
  twin_following:=substring(definition from strpos(definition,twin_marker)+length(twin_marker));
  if ltrim(twin_following) like ',''atrasado''%' then
   execute replace(definition,twin_marker,twin_marker||',''pendente'',''para_execu__o''');
  elsif ltrim(twin_following) like ')%' then
   execute replace(definition,twin_marker,twin_marker||',''pendente'',''para_execu__o'',''atrasado''');
  else
   raise exception 'Ordem dos status do gêmeo digital divergente';
  end if;
 end loop;
end
$projections$;

notify pgrst,'reload schema';
commit;
