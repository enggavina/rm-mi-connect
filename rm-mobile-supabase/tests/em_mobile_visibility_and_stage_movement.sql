-- Run after the fixture portion of mobile_project_cache.sql in one transaction.
\set ON_ERROR_STOP on

do $test$
declare
 filters jsonb:='{"q":"OS-CACHE-","status":null,"client":null,"cell":null,"page":1,"planning":true}';
 result jsonb;
 base jsonb;
 target uuid:=pg_temp.mc_id(103);
 origin uuid:=pg_temp.mc_id(101);
 stage uuid:=pg_temp.mc_id(1280);
 terminal uuid:=pg_temp.mc_id(1281);
 other_rule uuid:=pg_temp.mc_id(1282);
 missing_destination uuid:=pg_temp.mc_id(1283);
 project uuid:=pg_temp.mc_id(301);
 token text;
begin
 update public.rm_projetos set status_pcp='equipamento_em_inspe__o' where id=pg_temp.mc_id(303);
 update public.rm_celulas_projeto set visibilidade=false where id in (pg_temp.mc_id(499),pg_temp.mc_id(403));
 update public.rm_celulas_projeto set visibilidade=false,status='finalizado' where id=pg_temp.mc_id(404);
 insert into public.rm_projetos(id,numero) values(pg_temp.mc_id(1284),'OS-CACHE-NO-ALLOCATION');
 insert into rm_private.workshop_project_ownership(id,workshop_id) values(pg_temp.mc_id(1284),pg_temp.mc_id(1));
 update public.rm_celulas_projeto set visibilidade=false where id=pg_temp.mc_id(406);
 base:=rm_private.workshop_project_read_data_v1('project_list',filters,pg_temp.mc_id(1));
 perform pg_temp.mc_check((base->>'total')::int=28,'neutral filter retains every project in the office');
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||'{"mobile_visibility":"visible"}',pg_temp.mc_id(1));
 perform pg_temp.mc_check((result->>'total')::int=25,'split projects and finalised allocations are visible');
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||jsonb_build_object(
   'mobile_visibility','hidden','client',pg_temp.mc_id(201),'q','OS-CACHE-3','status','equipamento_em_inspe__o'),pg_temp.mc_id(1));
 perform pg_temp.mc_check((result->>'total')::int=1,'hidden filter matches both client and project status and text');
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||jsonb_build_object('mobile_visibility','hidden','q','OS-CACHE-1','cell',target),pg_temp.mc_id(1));
 perform pg_temp.mc_check(result#>>'{rows,0,mobile_visibility}'='hidden','cell selection applies to the actual allocation');
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||'{"page":2}',pg_temp.mc_id(1));
 perform pg_temp.mc_check(jsonb_array_length(result->'rows')=3,'filtering and sorting preserve second page');
 insert into public.rm_tipos_equipamento(id,nome) values(pg_temp.mc_id(1290),'Motor do ensaio');
 insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
  values('equipment_type',pg_temp.mc_id(1290),pg_temp.mc_id(1));
 update public.rm_projetos set tipo_equipamento_id=pg_temp.mc_id(1290),chegada_do_equipamento='2026-12-03 00:15:00-03',
  data_prevista_final='2026-12-05 00:00:00-03' where id=pg_temp.mc_id(303);
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||jsonb_build_object('mobile_visibility','hidden','extra',
   jsonb_build_object('type',pg_temp.mc_id(1290),'from','2026-12-03','until','2026-12-03','due','2026-12-05','sort','deadline')),pg_temp.mc_id(1));
 perform pg_temp.mc_check((result->>'total')::int=1 and result#>>'{rows,0,id}'=pg_temp.mc_id(303)::text,
  'visibility combines with equipment type, reception period, due date and deadline order');

 perform pg_temp.mc_check(public.rm_project_mobile_visibility_v1(pg_temp.mc_id(1284),null)='unconfigured','missing allocation remains unconfigured');
 perform pg_temp.mc_check(public.rm_project_mobile_visibility_v1(project,null)='mixed','mixed case has its own indicator');
 result:=rm_private.workshop_project_read_data_v1('project_list',filters||'{"mobile_visibility":"hidden","q":"OS-CACHE-3"}',pg_temp.mc_id(2));
 perform pg_temp.mc_check((result->>'total')::int=0,'visibility never widens project scope');
 perform pg_temp.mc_check((select not visibilidade from public.rm_celulas_projeto where id=pg_temp.mc_id(499)),'filter writes no records');

 insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_projeto_id,celula_origem_id,celula_destino_id,status_cel_proj,bloquear_avanco_sem_aprov,aprovadores_ids)
 values(stage,project,pg_temp.mc_id(401),origin,target,'pendente',true,array[pg_temp.mc_id(41)]),
 (terminal,project,pg_temp.mc_id(401),origin,null,'pendente',false,array[pg_temp.mc_id(41)]),
 (other_rule,project,pg_temp.mc_id(401),origin,target,'em_dia',true,array[pg_temp.mc_id(41)]),
 (missing_destination,project,pg_temp.mc_id(401),origin,null,'retornado',false,array[pg_temp.mc_id(41)]);
 result:=public.rm_stage_movement_preview_v1(stage,'liberar');
 perform pg_temp.mc_check(result->>'kind'='waiting' and result->>'pendingDestination'='Célula local 3','waiting is explicit for a shared gate');
 perform pg_temp.mc_check(public.rm_stage_movement_preview_v1(terminal,'liberar')->>'kind'='final','destination-free end of route');
 perform pg_temp.mc_check(public.rm_stage_movement_preview_v1(missing_destination,'retornar')->>'kind'='invalid','return without destination is invalid');
 token:=result->>'version';
 update public.rm_aprovacoes_etapas set status='aprovado' where id=other_rule;
 result:=public.rm_stage_movement_preview_v1(stage,'liberar');
 perform pg_temp.mc_check(result->>'kind'='advance' and result#>>'{destinations,0,id}'=target::text,'release uses the configured project rule');
 begin
   perform set_config('rm.stage_movement_expected',token,true);
   perform public.rm_transition_stage_approval_v1(stage,pg_temp.mc_id(41),'liberar',null);
   raise exception 'a stale confirmation moved the project';
 exception when sqlstate 'PT412' then null;
 end;
 perform pg_temp.mc_check((select status='nulo' from public.rm_aprovacoes_etapas where id=stage),'rejected confirmation has no audit or mutation');
 perform set_config('rm.stage_movement_expected',result->>'version',true);
 result:=public.rm_transition_stage_approval_v1(stage,pg_temp.mc_id(41),'liberar','Ensaio de liberação');
 perform pg_temp.mc_check((select movement#>>'{destinations,0,id}'=target::text and movement->>'note'='Ensaio de liberação'
   from public.rm_logs_aprovacao where id=(result->>'log_id')::uuid),'new movement is linked precisely to the shared audit');
end
$test$;

select 'PASS: visibilidade por alocação, filtros combinados e confirmação de movimentação' as result;
rollback;
