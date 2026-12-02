begin;
set local lock_timeout='5s';

create table rm_private.budget_release_cells (
 workshop_id uuid not null references rm_private.workshop_references(id),
 cell_id uuid primary key references public.rm_celulas(id) on delete cascade
);

create table rm_private.budget_release_notifications (
 submission_id uuid primary key, -- Approval audit log ID, unique for each actual release.
 mobile_protocol uuid not null unique,
 project_id uuid not null,
 workshop_id uuid not null references rm_private.workshop_references(id),
 cell_id uuid not null,
 snapshot jsonb not null,
 occurred_at timestamptz not null,
 status text not null default 'pending' check (status in ('pending','processing','retry','accepted','failed','review')),
 delivery jsonb,
 attempts integer not null default 0,
 first_attempt_at timestamptz,
 last_attempt_at timestamptz,
 next_attempt_at timestamptz not null default clock_timestamp(),
 lease uuid,
 lease_until timestamptz,
 accepted_at timestamptz,
 provider_id text,
 last_error text
);
create index budget_release_notifications_due on rm_private.budget_release_notifications(next_attempt_at,occurred_at)
 where status in ('pending','processing','retry');
alter table rm_private.budget_release_cells enable row level security;
alter table rm_private.budget_release_notifications enable row level security;
revoke all on rm_private.budget_release_cells,rm_private.budget_release_notifications from public,anon,authenticated,service_role;

-- The native and browser issuers share a writer. Record the trusted issuer on
-- its private permit. Permits that predate this migration have no mail source.
alter table rm_private.mobile_workshop_mutation_permits
 add column stage_origin text check(stage_origin in ('android','web'));

create function rm_private.budget_release_allocation_v1(p_stage uuid,p_office uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('allocation',d.id,'visible',d.visibilidade,'status',d.status)
 from public.rm_aprovacoes_etapas a
 join rm_private.budget_release_cells b on b.cell_id=a.celula_destino_id and b.workshop_id=p_office
 join public.rm_celulas_projeto d on d.projeto_id=a.projeto_id and d.celula_id=b.cell_id
 where a.id=p_stage and a.ativo and rm_private.workshop_stage_owned_v1(a.id,p_office)
$$;

create function rm_private.queue_budget_release_v1(p_protocol uuid,p_office uuid,p_operator uuid,p_stage uuid,
 p_log uuid,p_before jsonb,p_observation text) returns void
language plpgsql set search_path='' as $$
declare current_target jsonb;
begin
 current_target:=rm_private.budget_release_allocation_v1(p_stage,p_office);
 if current_target is null or current_target=p_before or current_target->>'allocation' is distinct from p_before->>'allocation'
  or current_target->'visible' is distinct from 'true'::jsonb
  or current_target->>'status' not in ('pendente','para_execu__o') then return; end if;

 insert into rm_private.budget_release_notifications(submission_id,mobile_protocol,project_id,workshop_id,cell_id,snapshot,occurred_at)
 select l.id,p_protocol,p.id,w.id,d.id,jsonb_build_object(
  'schema_version',1,'event_type','em.orcamento.projeto_liberado',
  'event_id',l.id,'ocorrido_em',l.data_aprovacao,'origem','em_android',
  'oficina',jsonb_build_object('id',w.id,'codigo',w.code),
  'projeto',jsonb_build_object('id',p.id,'os',nullif(left(btrim(p.numero),100),''),'nome',nullif(left(btrim(p.nome),4000),''),
   'cliente',nullif(left(btrim(coalesce(c.nome,p.cliente_nome_exportacao)),4000),''),
   'equipamento',nullif(left(btrim(coalesce(nullif(e.descricao,''),p.descricao_equipamento)),4000),'')),
  'liberacao',jsonb_build_object('etapa_id',a.id,'protocolo_mobile',p_protocol,
   'celula_origem',jsonb_build_object('id',o.id,'nome',left(o.nome,400)),
   'celula_destino',jsonb_build_object('id',d.id,'nome',left(d.nome,400)),
   'aprovador',jsonb_build_object('id',u.id,'nome',nullif(left(btrim(u.nome),4000),'')),
   'observacoes',nullif(left(btrim(p_observation),10000),''))),l.data_aprovacao
 from public.rm_aprovacoes_etapas a
 join public.rm_logs_aprovacao l on l.id=p_log and l.projeto_id=a.projeto_id and l.celula_id=a.celula_origem_id
  and l.aprovador_id=p_operator and l.status_aprovacao='aprovado' and l.data_aprovacao is not null
 join public.rm_projetos p on p.id=a.projeto_id
 join public.rm_users u on u.id=l.aprovador_id
 join public.rm_celulas o on o.id=a.celula_origem_id
 join public.rm_celulas d on d.id=a.celula_destino_id
 join rm_private.workshop_references w on w.id=p_office
 left join public.rm_clientes c on c.id=p.cliente_id and rm_private.workshop_read_owned_v1('client',c.id,p_office)
 left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
 where a.id=p_stage and a.status='aprovado'
  and not exists(select 1 from public.rm_aprovacoes_etapas x where x.projeto_id=p.id and x.celula_destino_id=d.id
   and x.ativo and x.bloquear_avanco_sem_aprov and x.status is distinct from 'aprovado')
 on conflict do nothing;
end
$$;

do $integrate$
declare
 issuer text:=pg_get_functiondef('public.rm_authorize_mobile_workshop_mutation_v1(uuid,uuid,text,jsonb,uuid,text,jsonb)'::regprocedure);
 web text:=pg_get_functiondef('public.rm_authorize_online_stage_approval_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,uuid,jsonb)'::regprocedure);
 gateway text:=pg_get_functiondef('public.rm_mobile_workshop_mutate_v1(uuid,text,jsonb,text)'::regprocedure);
 stamp constant text:=' if not found then raise exception ''O protocolo pertence a outro registro.'' using errcode=''PT409'';end if;';
 browser_stamp constant text:='  p_client_submission_id,operation,p_params);';
 vars constant text:=' mutation_result jsonb; confirmation jsonb;';
 writer constant text:=' mutation_result:=public.rm_mobile_mutate_v1(p_client_submission_id,p_rpc_name,p_params,p_operator_token);';
 reply constant text:=' return mutation_result||jsonb_build_object(''confirmacao'',confirmation);';
begin
 if cardinality(string_to_array(issuer,stamp)) is distinct from 2
  or cardinality(string_to_array(web,browser_stamp)) is distinct from 2
  or cardinality(string_to_array(gateway,vars)) is distinct from 2
  or cardinality(string_to_array(gateway,writer)) is distinct from 2
  or cardinality(string_to_array(gateway,reply)) is distinct from 2 then raise exception 'Unexpected stage approval gateway';end if;
 execute replace(issuer,stamp,stamp||$native$
 if p_rpc_name='rm_transition_stage_approval_v1' then
  update rm_private.mobile_workshop_mutation_permits set stage_origin='android'
  where submission_id=p_client_submission_id and rpc_name=p_rpc_name;
 end if;
$native$);
 execute replace(web,browser_stamp,browser_stamp||$browser$
 update rm_private.mobile_workshop_mutation_permits set stage_origin='web'
 where submission_id=p_client_submission_id and rpc_name=operation;
$browser$);
 gateway:=replace(gateway,vars,vars||' budget_before jsonb;');
 gateway:=replace(gateway,writer,$before$
 if permit.stage_origin='android' and p_rpc_name='rm_transition_stage_approval_v1' and p_params->>'p_acao'='liberar' then
  budget_before:=rm_private.budget_release_allocation_v1((p_params->>'p_aprovacao_etapa_id')::uuid,permit.workshop_id);
 end if;
$before$||writer);
 execute replace(gateway,reply,$after$
 if budget_before is not null and mutation_result->>'novo_status_etapa'='aprovado'
  and mutation_result->'idempotent_replay' is distinct from 'true'::jsonb then
  perform rm_private.queue_budget_release_v1(p_client_submission_id,permit.workshop_id,permit.operator_id,
   (mutation_result->>'aprovacao_etapa_id')::uuid,(mutation_result->>'log_id')::uuid,budget_before,p_params->>'p_observacao');
 end if;
$after$||reply);
end
$integrate$;

create function public.rm_claim_budget_release_notification_v1(p_routes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job rm_private.budget_release_notifications; now_at timestamptz:=clock_timestamp();
begin
 if jsonb_typeof(p_routes) is distinct from 'object' or octet_length(p_routes::text)>64000 then
  raise exception 'Configuração inválida para notificações.' using errcode='22023';
 end if;
 update rm_private.budget_release_notifications q set status='review',last_error='destination_unavailable',lease=null,lease_until=null
 where q.status in ('pending','processing','retry') and coalesce(q.lease_until,q.next_attempt_at)<=now_at
  and p_routes?(q.snapshot->'oficina'->>'codigo')
  and not (rm_private.workshop_project_owned_v1(q.project_id,q.workshop_id)
   and rm_private.workshop_cell_owned_v1(q.cell_id,q.workshop_id)
   and exists(select 1 from rm_private.budget_release_cells b where b.workshop_id=q.workshop_id and b.cell_id=q.cell_id));
 update rm_private.budget_release_notifications q set status='review',last_error='delivery_confirmation_expired',lease=null,lease_until=null
 where q.status in ('processing','retry') and coalesce(q.lease_until,q.next_attempt_at)<=now_at
  and (q.first_attempt_at<=now_at-interval '14 minutes' or q.attempts>=10)
  and p_routes?(q.snapshot->'oficina'->>'codigo');

 with candidate as (
  select q.submission_id from rm_private.budget_release_notifications q
  where q.status in ('pending','retry','processing') and q.next_attempt_at<=now_at
   and (q.lease_until is null or q.lease_until<=now_at) and p_routes?(q.snapshot->'oficina'->>'codigo')
   and rm_private.workshop_project_owned_v1(q.project_id,q.workshop_id)
   and rm_private.workshop_cell_owned_v1(q.cell_id,q.workshop_id)
   and exists(select 1 from rm_private.budget_release_cells b where b.workshop_id=q.workshop_id and b.cell_id=q.cell_id)
  order by q.next_attempt_at,q.occurred_at,q.submission_id for update skip locked limit 1
 )
 update rm_private.budget_release_notifications q set status='processing',attempts=q.attempts+1,
  first_attempt_at=coalesce(q.first_attempt_at,now_at),last_attempt_at=now_at,lease=gen_random_uuid(),
  lease_until=now_at+interval '2 minutes',delivery=coalesce(q.delivery,p_routes->(q.snapshot->'oficina'->>'codigo'))
 from candidate c where q.submission_id=c.submission_id returning q.* into job;
 if not found then return null;end if;
 return jsonb_build_object('submission_id',job.submission_id,'lease',job.lease,'snapshot',job.snapshot,
  'delivery',job.delivery,'retry_until',job.first_attempt_at+interval '14 minutes');
end
$$;

create function public.rm_finish_budget_release_notification_v1(
 p_submission uuid,p_lease uuid,p_outcome text,p_provider_id text,p_error text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_outcome is null or p_outcome not in ('accepted','retry','failed','review')
  or (p_outcome='accepted' and (p_provider_id is null or length(p_provider_id)>254 or p_provider_id !~ '^<[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+>$'))
  or (p_outcome<>'accepted' and (p_error is null or p_error !~ '^[a-z0-9_]{1,80}$')) then
  raise exception 'Resultado inválido para notificação.' using errcode='22023';
 end if;
 update rm_private.budget_release_notifications q set status=p_outcome,lease=null,lease_until=null,
  provider_id=case when p_outcome='accepted' then p_provider_id end,
  accepted_at=case when p_outcome='accepted' then clock_timestamp() end,
  last_error=case when p_outcome<>'accepted' then p_error end,
  next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,30*2^least(q.attempts,7))::integer)
 where q.submission_id=p_submission and q.status='processing' and q.lease=p_lease and q.lease_until>clock_timestamp();
 return found;
end
$$;

revoke all on function rm_private.budget_release_allocation_v1(uuid,uuid),
 rm_private.queue_budget_release_v1(uuid,uuid,uuid,uuid,uuid,jsonb,text),
 public.rm_claim_budget_release_notification_v1(jsonb),public.rm_finish_budget_release_notification_v1(uuid,uuid,text,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.rm_claim_budget_release_notification_v1(jsonb),
 public.rm_finish_budget_release_notification_v1(uuid,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
