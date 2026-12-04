\set ON_ERROR_STOP on
begin;
set local time zone 'Pacific/Auckland';

create function pg_temp.test_id(n int) returns uuid language sql immutable as $$
 select ('22900000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.verify(v boolean,msg text) returns void language plpgsql as $$
begin
 if v is distinct from true then raise exception 'FAIL: %',msg; end if;
end $$;

select rm_private.workshop_adopt_bma_roots_v1(
 '[{"id":"22900000-0000-4000-8000-000000000001","code":"BMA"},{"id":"22900000-0000-4000-8000-000000000002","code":"BRJ"},{"id":"22900000-0000-4000-8000-000000000003","code":"BBH"}]',
 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
 (select count(*) from public.rm_projetos),(select count(*) from public.rm_celulas));

insert into public.rm_projetos(id,nome,status_pcp,data_contratual,data_real_de_entrega,data_prevista_final)
select pg_temp.test_id(n),'LOCAL EM-002 '||n,st::public.rm_status_pcp_enum,due,delivered,'2026-12-01T15:00:00Z'
from (values
 (11,'pendente','2026-12-03T02:59:59Z'::timestamptz,null::timestamptz),
 (12,'para_execu__o','2026-12-02T21:00:00Z',null),
 (13,'pendente','2026-12-03T03:00:00Z',null),
 (14,'para_execu__o','2026-12-04T03:00:00Z',null),
 (15,'finalizando_para_faturar','2026-12-02T21:00:00Z',null),
 (16,'atrasado','2026-12-02T21:00:00Z',null),
 (17,'pendente',null,null),
 (18,'pendente','-infinity',null),
 (19,'para_execu__o','2026-12-02T21:00:00Z','2026-12-02T22:00:00Z'),
 (20,'pendente','2026-12-02T21:00:00Z',null),
 (21,'para_execu__o','infinity',null),
 (22,null,'2026-12-02T21:00:00Z',null)
) cases(n,st,due,delivered);
insert into rm_private.workshop_project_ownership(id,workshop_id)
select pg_temp.test_id(n),pg_temp.test_id(case when n=12 then 2 else 1 end)
from generate_series(11,22) n where n<>20;
insert into public.rm_projetos(id,nome,status_pcp,data_contratual)
select gen_random_uuid(),'LOCAL OUTRO STATUS',status,'2026-12-02T21:00:00Z'
from unnest(enum_range(null::public.rm_status_pcp_enum)) status where status not in('pendente','para_execu__o');
insert into rm_private.workshop_project_ownership(id,workshop_id)
select id,pg_temp.test_id(1) from public.rm_projetos where nome='LOCAL OUTRO STATUS';
insert into public.rm_celulas(id,nome) values(pg_temp.test_id(4),'LOCAL Célula');
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id) values(pg_temp.test_id(4),pg_temp.test_id(1));
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,status,data_limite)
values(pg_temp.test_id(5),pg_temp.test_id(11),pg_temp.test_id(4),'para_execu__o','2026-12-02T20:00:00Z');
create temp table before_overdue as select p.id,to_jsonb(p) as row from public.rm_projetos p;
create temp table before_allocation as select to_jsonb(a) row from public.rm_celulas_projeto a where id=pg_temp.test_id(5);

select pg_temp.verify((select count(*)=3 from public.rm_option_sets where option_set_key='status_pcp'
 and option_key in ('pendente','para_execu__o','atrasado') and is_active),'PCP options');
select pg_temp.verify(not has_function_privilege('anon','public.rm_process_project_overdue_v1()','EXECUTE')
 and not has_function_privilege('authenticated','public.rm_process_project_overdue_v1()','EXECUTE')
 and has_function_privilege('service_role','public.rm_process_project_overdue_v1()','EXECUTE')
 and not has_function_privilege('service_role','rm_private.run_project_overdue_v1(timestamptz,integer)','EXECUTE')
 and not has_table_privilege('service_role','rm_private.project_overdue_events','INSERT'),'least privilege and database clock');
select pg_temp.verify(rm_private.run_project_overdue_v1('2026-12-03T03:04:59Z',1)->>'state'='waiting'
 and not exists(select 1 from rm_private.project_overdue_runs),'no run before 00:05');

create temp table batch_result as select rm_private.run_project_overdue_v1('2026-12-03T03:05:00Z',1) receipt;
select pg_temp.verify((select receipt @> '{"state":"pending","updated":1,"total_updated":1}' from batch_result),'first batch, due items remain');
truncate batch_result;
insert into batch_result select rm_private.run_project_overdue_v1('2026-12-03T03:05:15Z',1);
select pg_temp.verify((select receipt @> '{"state":"completed","updated":1,"total_updated":2}' from batch_result),'second batch completes');
truncate batch_result;
insert into batch_result select rm_private.run_project_overdue_v1('2026-12-03T13:00:00Z',5);
select pg_temp.verify((select receipt @> '{"state":"already_completed","updated":0,"total_updated":2}' from batch_result),'daily replay');

select pg_temp.verify((select count(*)=2 from public.rm_projetos where id in(pg_temp.test_id(11),pg_temp.test_id(12)) and status_pcp='atrasado')
 and not exists(select 1 from before_overdue b join public.rm_projetos p on p.id=b.id
  where b.id not in(pg_temp.test_id(11),pg_temp.test_id(12)) and to_jsonb(p) is distinct from b.row)
 and (select to_jsonb(a)=(select row from before_allocation) from public.rm_celulas_projeto a where id=pg_temp.test_id(5)),
 'only two projects changed; same day, other PCP statuses, deliveries, missing/invalid dates and cells preserved');
select pg_temp.verify((select count(*)=2 from rm_private.project_overdue_events where business_day='2026-12-03'
 and actor='system_automation' and new_status='atrasado' and occurred_at in('2026-12-03T03:05:00Z','2026-12-03T03:05:15Z')
 and ((project_id=pg_temp.test_id(11) and previous_status='pendente' and workshop_id=pg_temp.test_id(1))
   or (project_id=pg_temp.test_id(12) and previous_status='para_execu__o' and workshop_id=pg_temp.test_id(2)))),
 'one preserved event per project and day with previous status, actor, timestamp and office');

insert into auth.users(id) values(pg_temp.test_id(30));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.test_id(31),pg_temp.test_id(30),'LOCAL Gestor','administrador');
select set_config('request.jwt.claim.sub',pg_temp.test_id(30)::text,true);
select pg_temp.verify((rm_private.workshop_project_audit_v1(pg_temp.test_id(1),pg_temp.test_id(11),'operations',1,array[]::text[])
 ->'items'->0) @> '{"topic":"project","action":"project_became_overdue","source":"automation","actor_name":"Automação do sistema","actor_id":null,"changes":[{"field":"status_pcp","before":"pendente","after":"atrasado"}]}',
 'visible in scoped project history without cell topics');
select pg_temp.verify((rm_private.workshop_project_audit_v1(pg_temp.test_id(2),pg_temp.test_id(11),'operations',1,array[]::text[])
 ->>'total')::int=0,'events from another office do not leak');
select pg_temp.verify(not exists(select 1 from rm_private.project_audit_events_v1(pg_temp.test_id(11),'cells',array[]::text[])),
 'project automation never becomes a cell event');
select pg_temp.verify((public.rm_web_project_audit_v1(pg_temp.test_id(11),'operations',1,array[]::text[])->'items'->0->>'actor_name')='Automação do sistema',
 'legacy reader preserves the system actor');

update public.rm_projetos set data_contratual='2027-01-03T03:00:00Z' where id=pg_temp.test_id(11);
select pg_temp.verify(rm_private.run_project_overdue_v1('2026-12-04T03:06:00Z',30)->>'state'='completed','catch-up after 00:05');
select pg_temp.verify((select status_pcp='atrasado' from public.rm_projetos where id=pg_temp.test_id(11))
 and (select status_pcp='atrasado' from public.rm_projetos where id=pg_temp.test_id(13)),
 'yesterday is now overdue and rescheduling never auto-reverts status');

select 'EM-002 funcional: horário, limites civis, lotes, replay, projeções, permissões e registros preservados' as proof;
rollback;
