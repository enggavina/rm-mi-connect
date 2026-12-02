-- The project cache fixture supplies validated tablet/operator pairs and a transactional database.
savepoint budget_release_contract;
insert into public.rm_celulas(id,nome) values(pg_temp.mc_id(104),'Orçamentos'),(pg_temp.mc_id(105),'Outra etapa');
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
 values(pg_temp.mc_id(104),pg_temp.mc_id(1)),(pg_temp.mc_id(105),pg_temp.mc_id(1));
insert into rm_private.budget_release_cells(workshop_id,cell_id) values(pg_temp.mc_id(1),pg_temp.mc_id(104));

insert into public.rm_tablet_celula_users(celula_id,identidade_id) values
 (pg_temp.mc_id(101),pg_temp.mc_id(31)),(pg_temp.mc_id(103),pg_temp.mc_id(41)),(pg_temp.mc_id(104),pg_temp.mc_id(41));
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,status)
 values(pg_temp.mc_id(480),pg_temp.mc_id(303),pg_temp.mc_id(103),true,'pendente'),
 (pg_temp.mc_id(481),pg_temp.mc_id(303),pg_temp.mc_id(104),false,'pendente'),
 (pg_temp.mc_id(482),pg_temp.mc_id(304),pg_temp.mc_id(104),false,'pendente'),
 (pg_temp.mc_id(483),pg_temp.mc_id(305),pg_temp.mc_id(105),false,'pendente');

insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_destino_id,celula_projeto_id,
 status,status_cel_proj,bloquear_avanco_sem_aprov,aprovadores_ids,aprovadores_retorno_ids)
 select pg_temp.mc_id(stage),pg_temp.mc_id(project),pg_temp.mc_id(source),pg_temp.mc_id(destination),pg_temp.mc_id(allocation),
 'nulo','pendente',true,array[pg_temp.mc_id(41)],array[pg_temp.mc_id(41)]
 from (values(966,303,101,104,403),(967,303,103,104,480),(968,304,101,104,404),(969,305,101,105,405))
 as stages(stage,project,source,destination,allocation);

create function pg_temp.budget_call(protocol uuid,stage uuid,action text,origin text default 'android') returns jsonb
language plpgsql as $$
declare payload jsonb; result jsonb;
 operation constant text:='rm_transition_stage_approval_v1';
begin
 perform set_config('request.jwt.claim.sub',pg_temp.mc_id(11)::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(21),'aal','aal1')::text,true);
 payload:=jsonb_build_object('p_aprovacao_etapa_id',stage,'p_acao',action,'p_observacao','Observação da decisão');
 if origin='web' then
  perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
   pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(304),pg_temp.mc_id(404),protocol,payload);
 else
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
   pg_temp.mc_context(1),protocol,operation,payload);
 end if;
 set local role authenticated;
 result:=public.rm_mobile_workshop_mutate_v1(protocol,operation,payload,repeat('1',64));
 reset role;
 return result;
end;
$$;

do $budget$
declare result jsonb; claim jsonb; retry jsonb; reverse_id uuid; log_id uuid;
 first_protocol uuid:=pg_temp.mc_id(9101); final_protocol uuid:=pg_temp.mc_id(9102);
 address constant jsonb:='{"from":"em@example.invalid","fromName":"EM","to":["budget@example.invalid"],"cc":[],"portalOrigin":"https://em.example.invalid"}';
 route constant jsonb:=jsonb_build_object('BMA',address);
begin
 perform pg_temp.mc_check(not has_table_privilege('authenticated','rm_private.budget_release_notifications','select')
  and not has_function_privilege('authenticated','public.rm_claim_budget_release_notification_v1(jsonb)','execute')
  and not has_function_privilege('anon','public.rm_finish_budget_release_notification_v1(uuid,uuid,text,text,text)','execute'),
  'approval email queue is private');

 result:=pg_temp.budget_call(first_protocol,pg_temp.mc_id(966),'liberar');
 perform pg_temp.mc_check(result->>'novo_status_etapa'='aprovado'
  and not exists(select 1 from rm_private.budget_release_notifications)
  and not (select visibilidade from public.rm_celulas_projeto where id=pg_temp.mc_id(481)),
  'a partial approval does not queue a budget release');
 result:=pg_temp.budget_call(final_protocol,pg_temp.mc_id(967),'liberar');
 log_id:=(result->>'log_id')::uuid;
 perform pg_temp.mc_check((select visibilidade and status='para_execu__o' from public.rm_celulas_projeto where id=pg_temp.mc_id(481))
  and exists(select 1 from rm_private.budget_release_notifications n where n.submission_id=log_id and n.mobile_protocol=final_protocol
   and n.project_id=pg_temp.mc_id(303) and n.workshop_id=pg_temp.mc_id(1)
   and n.snapshot->'liberacao'->>'observacoes'='Observação da decisão'),
  'final approved release writes one event from the authenticated audit entry');
 result:=pg_temp.budget_call(final_protocol,pg_temp.mc_id(967),'liberar');
 perform pg_temp.mc_check(result->>'idempotent_replay'='true' and (select count(*)=1 from rm_private.budget_release_notifications),
  'a resent Android protocol does not queue a second message');
 result:=pg_temp.budget_call(pg_temp.mc_id(9103),pg_temp.mc_id(968),'liberar','web');
 perform pg_temp.mc_check(result->>'novo_status_etapa'='aprovado' and (select visibilidade from public.rm_celulas_projeto where id=pg_temp.mc_id(482))
  and (select count(*)=1 from rm_private.budget_release_notifications),'the operational web bypasses the Android mail gate');
 result:=pg_temp.budget_call(pg_temp.mc_id(9104),pg_temp.mc_id(969),'liberar');
 perform pg_temp.mc_check(result->>'novo_status_etapa'='aprovado' and (select count(*)=1 from rm_private.budget_release_notifications),
  'a release to an unconfigured destination does not send mail');
 perform pg_temp.mc_check(public.rm_claim_budget_release_notification_v1(jsonb_build_object('BRJ',address)) is null,
  'a different workshop mail route cannot claim the BMA email');

 claim:=public.rm_claim_budget_release_notification_v1(route);
 perform pg_temp.mc_check(claim->>'submission_id'=log_id::text and claim->'delivery'=address
  and claim->'snapshot'->'projeto'->>'cliente'='Cliente local BMA'
  and claim->'snapshot'->'projeto'->>'os'='OS-CACHE-3'
  and claim->'snapshot'->'liberacao'->'celula_destino'->>'nome'='Orçamentos'
  and claim->'snapshot'->'liberacao'->'aprovador'->>'nome'='Operador local 1',
  'complete notification retains the approved project, destination and author');
 perform pg_temp.mc_check(public.rm_finish_budget_release_notification_v1(log_id,(claim->>'lease')::uuid,'retry',null,'provider_http_503'),
  'provider failure records a retry without rolling back approval');
 update rm_private.budget_release_notifications set next_attempt_at=clock_timestamp() where submission_id=log_id;
 retry:=public.rm_claim_budget_release_notification_v1(jsonb_build_object('BMA',address||'{"to":["changed@example.invalid"]}'));
 perform pg_temp.mc_check(retry->'delivery'=claim->'delivery' and retry->'snapshot'=claim->'snapshot'
  and retry->>'retry_until'=claim->>'retry_until','provider retry freezes delivery and original evidence');
 perform pg_temp.mc_check(public.rm_finish_budget_release_notification_v1(log_id,(retry->>'lease')::uuid,'accepted','<qa@smtp.example.invalid>',null)
  and public.rm_claim_budget_release_notification_v1(route) is null,'provider acceptance can be acknowledged only once');

 select id into reverse_id from public.rm_aprovacoes_etapas where projeto_id=pg_temp.mc_id(303)
  and celula_origem_id=pg_temp.mc_id(104) and celula_destino_id=pg_temp.mc_id(103) and status_cel_proj='retornado';
 update public.rm_celulas_projeto set status='retornado' where id=pg_temp.mc_id(481);
 result:=pg_temp.budget_call(pg_temp.mc_id(9105),reverse_id,'retornar');
 perform pg_temp.mc_check(result->>'novo_status_etapa'='reprovado'
  and (select count(*)=1 from rm_private.budget_release_notifications),'return does not issue a release');
 update public.rm_celulas_projeto set status='pendente',visibilidade=true where id=pg_temp.mc_id(480);
 result:=pg_temp.budget_call(pg_temp.mc_id(9106),pg_temp.mc_id(967),'liberar');
 perform pg_temp.mc_check(result->>'novo_status_etapa'='aprovado'
  and (select count(*)=2 from rm_private.budget_release_notifications)
  and exists(select 1 from rm_private.budget_release_notifications where submission_id=(result->>'log_id')::uuid),
  'an actual new release after rework generates a new notification');
end
$budget$;
select 'PASS: Android budget release outbox after final approval, isolated from replay, browser, other destinations and workshops' result;
rollback to savepoint budget_release_contract;
release savepoint budget_release_contract;
