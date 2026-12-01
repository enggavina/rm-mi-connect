begin;
set local lock_timeout='5s';

create table rm_private.receiving_entry_cells (
 workshop_id uuid primary key references rm_private.workshop_references(id),
 cell_id uuid not null unique references public.rm_celulas(id) on delete cascade
);

create table rm_private.receiving_notifications (
 submission_id uuid primary key,
 project_id uuid not null unique,
 workshop_id uuid not null references rm_private.workshop_references(id),
 allocation_id uuid unique,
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
create index receiving_notifications_due on rm_private.receiving_notifications(next_attempt_at,occurred_at)
 where status in ('pending','processing','retry');
alter table rm_private.receiving_entry_cells enable row level security;
alter table rm_private.receiving_notifications enable row level security;
revoke all on rm_private.receiving_entry_cells,rm_private.receiving_notifications from public,anon,authenticated,service_role;

create function rm_private.record_receiving_request_v1(
 p_submission uuid,p_project uuid,p_equipment uuid,p_operator uuid,p_office uuid,p_at timestamptz,p_pending boolean
) returns void language plpgsql set search_path='' as $$
declare
 chosen_cell uuid; allocation uuid; data jsonb;
begin
 if p_office is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project::text,11));
 if exists(select 1 from rm_private.receiving_notifications where project_id=p_project or submission_id=p_submission) then return; end if;
 select jsonb_build_object(
  'schema_version',1,'event_type','em.recebimento.solicitacao_abertura.criada',
  'event_id',p_submission,'ocorrido_em',p_at,'origem','em_android','status','aguardando_validacao',
  'oficina',jsonb_build_object('id',w.id,'codigo',w.code),
  'solicitacao',jsonb_build_object('protocolo',p_submission,'projeto_id',p.id,'os',nullif(left(btrim(p.numero),4000),''),
    'chegada_em',p.chegada_do_equipamento,'nota_fiscal',nullif(left(btrim(p.nota_fiscal),4000),''),
    'solicitante',jsonb_build_object('id',u.id,'nome',nullif(left(btrim(u.nome),4000),'')),
    'cliente',jsonb_build_object('id',c.id,'nome',nullif(left(btrim(c.nome),4000),'')),
    'equipamento',jsonb_build_object('id',e.id,
      'descricao',nullif(left(btrim(coalesce(nullif(e.descricao,''),p.descricao_equipamento)),4000),''),
      'tipo',nullif(left(btrim(t.nome),4000),''),'numero_serie',nullif(left(btrim(e.numero_serie),4000),''),
      'fabricante',nullif(left(btrim(e.fabricante),4000),''),'modelo',nullif(left(btrim(e.modelo),4000),''),
      'placa_motor',e.placa_motor::text),
    'observacoes',nullif(left(btrim(p.eventualidades),4000),''),'anexos_pendentes',p_pending))
 into data
 from public.rm_projetos p
 join rm_private.workshop_project_ownership o on o.id=p.id and o.workshop_id=p_office
 join rm_private.workshop_references w on w.id=o.workshop_id
 join public.rm_equipamentos e on e.id=p.equipamento_id and e.id=p_equipment and e.projeto_id=p.id
 join public.rm_clientes c on c.id=p.cliente_id
 join public.rm_users u on u.id=p.created_by_user_id and u.id=p_operator
 left join public.rm_tipos_equipamento t on t.id=p.tipo_equipamento_id
 where p.id=p_project and rm_private.workshop_read_owned_v1('client',c.id,p_office);
 if data is null then return; end if;

 select conf.cell_id into chosen_cell from rm_private.receiving_entry_cells conf
 where conf.workshop_id=p_office;
 if not found then
  select (array_agg(c.id))[1] into chosen_cell
  from rm_private.workshop_cell_ownership o join public.rm_celulas c on c.id=o.cell_id
  where o.workshop_id=p_office and lower(btrim(c.nome)) in ('recebimento','recebimento de equipamentos')
  having count(*)=1;
 end if;
 if chosen_cell is not null and rm_private.workshop_cell_owned_v1(chosen_cell,p_office) then
  insert into public.rm_celulas_projeto(projeto_id,celula_id,visibilidade,numero_projeto,cliente_nome_export,created_at,updated_at)
  values(p_project,chosen_cell,true,data->'solicitacao'->>'os',data->'solicitacao'->'cliente'->>'nome',p_at,p_at)
  on conflict(projeto_id,celula_id) do nothing returning id into allocation;
 end if;

 insert into rm_private.receiving_notifications(submission_id,project_id,workshop_id,allocation_id,snapshot,occurred_at)
 values(p_submission,p_project,p_office,allocation,data,p_at);
end $$;

-- The intake row is navigation evidence. A real edit or route initialization
-- turns it into an operational row and restores all existing type locks.
create function rm_private.pristine_receiving_allocation_v1(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from rm_private.receiving_notifications n
  join public.rm_celulas_projeto a on a.id=n.allocation_id and a.projeto_id=n.project_id
  where a.id=p_id and a.updated_at=a.created_at and not a.retirada and a.status='pendente'
  and not exists(select 1 from rm_private.execution_sessions s where s.allocation_id=a.id)
  and not exists(select 1 from public.rm_comentarios c where c.projeto_id=a.projeto_id and c.celula_id=a.celula_id)
  and not exists(select 1 from rm_private.project_route_instances r where r.projeto_id=a.projeto_id));
$$;

do $route$
declare
  state_body text:=pg_get_functiondef('rm_private.project_route_state_v1(uuid)'::regprocedure);
  initialize_body text:=pg_get_functiondef('rm_private.initialize_project_route_v1(uuid,uuid,uuid)'::regprocedure);
  queue_body text:=pg_get_functiondef('public.rm_web_receivings_v1(text,text,integer,integer)'::regprocedure);
  equipment_body text:=pg_get_functiondef('public.rm_web_project_equipment_snapshot_v1(uuid)'::regprocedure);
  collection constant text:='or exists(select 1 from public.rm_celulas_projeto c where c.projeto_id=p_project)';
  equipment_flag constant text:='''can_change_type'',binding';
  slot constant text:=',cell_count+1,forms,p_actor,''supabase'') returning id into allocation;';
  counting constant text:='select projeto_id,count(*) filter(where not retirada) allocation_count,count(*) historical_allocation_count from public.rm_celulas_projeto group by projeto_id';
begin
  if array_length(string_to_array(state_body,collection),1) is distinct from 2
    or array_length(string_to_array(initialize_body,slot),1) is distinct from 2
    or array_length(string_to_array(equipment_body,equipment_flag),1) is distinct from 2
    or array_length(string_to_array(queue_body,counting),1) is distinct from 2 then
    raise exception 'Unexpected receiving and project route contract';
  end if;
  execute replace(state_body,collection,left(collection,-1)||' and not rm_private.pristine_receiving_allocation_v1(c.id))');
  execute replace(equipment_body,equipment_flag,$flag$'has_receiving_entry_allocation',exists(
   select 1 from public.rm_celulas_projeto a where a.projeto_id=p.id and rm_private.pristine_receiving_allocation_v1(a.id)),
  $flag$||equipment_flag);
  -- Existing allocation and event IDs survive when the formal routing
  -- template includes the receiving cell.
  initialize_body:=replace(initialize_body,'insert into public.rm_celulas_projeto(projeto_id,','insert into public.rm_celulas_projeto as entry(projeto_id,');
  execute replace(initialize_body,slot,$promote$,cell_count+1,forms,p_actor,'supabase')
   on conflict(projeto_id,celula_id) do update set numero_projeto=excluded.numero_projeto,
    cliente_nome_export=excluded.cliente_nome_export,tipo_equipamento_nome_export=excluded.tipo_equipamento_nome_export,
    escopo_abreviado=excluded.escopo_abreviado,status_historico=excluded.status_historico,
    visibilidade=entry.visibilidade or excluded.visibilidade,indice=excluded.indice,
    forms_ids=excluded.forms_ids,modified_by_id=excluded.modified_by_id,sync_source=excluded.sync_source
   where entry.updated_at=entry.created_at and not entry.retirada and entry.status='pendente'
    and exists(select 1 from rm_private.receiving_notifications n where n.allocation_id=entry.id and n.project_id=entry.projeto_id)
   returning id into allocation;
  if not found then raise exception 'A célula de recebimento mudou durante a classificação.' using errcode='PT409'; end if;$promote$);
  execute replace(queue_body,counting,$count$
    select projeto_id,count(*) filter(where not retirada) allocation_count,count(*) historical_allocation_count
    from public.rm_celulas_projeto where not rm_private.pristine_receiving_allocation_v1(id) group by projeto_id$count$);
end
$route$;

create function rm_private.receiving_request_effects_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.creation_phase is not null then
  perform rm_private.record_receiving_request_v1(new.submission_id,new.project_id,new.equipment_id,new.operator_id,
   new.workshop_id,coalesce(new.opened_at,new.completed_at),new.creation_phase='open');
 end if;
 return new;
end $$;
create trigger receiving_request_effects after insert on rm_private.receiving_workshop_protocols
for each row execute function rm_private.receiving_request_effects_v1();

-- Legacy BMA writers with previously proven origin can still create a request.
-- Scoped openings are recorded by the gateway after it verifies the workshop.
create function rm_private.receiving_legacy_request_effects_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare protocol uuid; project uuid; equipment uuid; office uuid; pending boolean;
begin
 if not exists(select 1 from rm_private.workshop_legacy_mobile_write_settings where singleton) then return new; end if;
 if tg_table_name='receiving_openings' then
  protocol:=new.client_submission_id; project:=new.project_id; equipment:=new.equipment_id; pending:=true;
 else
  if new.rpc_name<>'rm_submit_recebimento_v1' or new.params->>'p_projeto_id' is not null
   or new.result->>'updated_existing'='true' or new.result->>'resource_deleted'='true'
   or exists(select 1 from rm_private.receiving_openings where client_submission_id=new.client_submission_id)
   or new.result->>'projeto_id' is null or new.result->>'equipamento_id' is null then return new; end if;
  protocol:=new.client_submission_id; project:=(new.result->>'projeto_id')::uuid;
  equipment:=(new.result->>'equipamento_id')::uuid; pending:=false;
 end if;
 if exists(select 1 from rm_private.mobile_receiving_workshop_permits p
   where p.submission_id=protocol and p.gateway_xid=pg_current_xact_id_if_assigned()) then return new; end if;
 select o.workshop_id into office from rm_private.workshop_project_ownership o where o.id=project
  and o.workshop_id=rm_private.workshop_legacy_operator_office_v1(new.operator_id);
 perform rm_private.record_receiving_request_v1(protocol,project,equipment,new.operator_id,office,new.created_at,pending);
 return new;
end $$;
create trigger receiving_legacy_open_notice after insert on rm_private.receiving_openings
for each row execute function rm_private.receiving_legacy_request_effects_v1();
create trigger receiving_legacy_complete_notice after insert on rm_private.mobile_mutation_receipts
for each row when (new.rpc_name='rm_submit_recebimento_v1') execute function rm_private.receiving_legacy_request_effects_v1();

-- One worker gets one timed lease. The first attempt freezes the sender,
-- destination addresses and portal origin so retries use the same message.
create function public.rm_claim_receiving_notification_v1(p_routes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job rm_private.receiving_notifications; now_at timestamptz:=clock_timestamp();
begin
 if jsonb_typeof(p_routes) is distinct from 'object' or octet_length(p_routes::text)>64000 then
  raise exception 'Configuração inválida para notificações.' using errcode='22023';
 end if;
 update rm_private.receiving_notifications q set status='review',last_error='project_unavailable',lease=null,lease_until=null
 where q.status in ('pending','processing','retry') and coalesce(q.lease_until,q.next_attempt_at)<=now_at
  and p_routes?(q.snapshot->'oficina'->>'codigo')
  and not rm_private.workshop_project_owned_v1(q.project_id,q.workshop_id);
 update rm_private.receiving_notifications q set status='review',last_error='delivery_confirmation_expired',lease=null,lease_until=null
 where q.status in ('processing','retry') and coalesce(q.lease_until,q.next_attempt_at)<=now_at
  and (q.first_attempt_at<=now_at-interval '23 hours' or q.attempts>=10)
  and p_routes?(q.snapshot->'oficina'->>'codigo');
 with candidate as (
  select q.submission_id from rm_private.receiving_notifications q
  where q.status in ('pending','retry','processing') and q.next_attempt_at<=now_at
   and (q.lease_until is null or q.lease_until<=now_at) and p_routes?(q.snapshot->'oficina'->>'codigo')
   and rm_private.workshop_project_owned_v1(q.project_id,q.workshop_id)
  order by q.next_attempt_at,q.occurred_at,q.submission_id for update skip locked limit 1
 )
 update rm_private.receiving_notifications q set status='processing',
  attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,now_at),last_attempt_at=now_at,
  lease=gen_random_uuid(),lease_until=now_at+interval '2 minutes',
  delivery=coalesce(q.delivery,p_routes->(q.snapshot->'oficina'->>'codigo'))
 from candidate c where q.submission_id=c.submission_id returning q.* into job;
 if not found then return null; end if;
 return jsonb_build_object('submission_id',job.submission_id,'lease',job.lease,'snapshot',job.snapshot,'delivery',job.delivery);
end $$;

create function public.rm_finish_receiving_notification_v1(
 p_submission uuid,p_lease uuid,p_outcome text,p_provider_id text,p_error text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_outcome is null or p_outcome not in ('accepted','retry','failed') or
  (p_outcome='accepted' and (p_provider_id is null or p_provider_id !~ '^[a-zA-Z0-9_-]{1,128}$')) or
  (p_outcome<>'accepted' and (p_error is null or p_error !~ '^[a-z0-9_]{1,80}$')) then
  raise exception 'Resultado inválido para notificação.' using errcode='22023';
 end if;
 update rm_private.receiving_notifications q set
  status=p_outcome,lease=null,lease_until=null,provider_id=case when p_outcome='accepted' then p_provider_id end,
  accepted_at=case when p_outcome='accepted' then clock_timestamp() end,
  last_error=case when p_outcome<>'accepted' then p_error end,
  next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,30*2^least(q.attempts,7))::integer)
 where q.submission_id=p_submission and q.status='processing' and q.lease=p_lease and q.lease_until>clock_timestamp();
 return found;
end $$;

revoke all on function rm_private.record_receiving_request_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,boolean),
 rm_private.pristine_receiving_allocation_v1(uuid),
 rm_private.receiving_request_effects_v1(),rm_private.receiving_legacy_request_effects_v1(),
 public.rm_claim_receiving_notification_v1(jsonb),public.rm_finish_receiving_notification_v1(uuid,uuid,text,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.rm_claim_receiving_notification_v1(jsonb),
 public.rm_finish_receiving_notification_v1(uuid,uuid,text,text,text) to service_role;
-- The original PCP queue remains SECURITY INVOKER and reads only allocations
-- allowed by its RLS. Expose only this boolean to that read, never the outbox.
grant execute on function rm_private.pristine_receiving_allocation_v1(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
