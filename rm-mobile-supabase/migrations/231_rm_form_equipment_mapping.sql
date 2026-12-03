begin;
set local lock_timeout = '5s';

create function rm_private.form_equipment_field_v1(p_field text, p_type text) returns boolean
language sql immutable strict set search_path='' as $$
 select case
   when p_field in ('numero_serie','fabricante','modelo','descricao')
     then p_type in ('texto_curto','texto_longo')
   when p_field in ('potencia','tensao_estator','corrente_estator','corrente_partida','rotacao','frequencia','peso')
     then p_type in ('texto_curto','texto_longo','numero')
   else false end
$$;
revoke all on function rm_private.form_equipment_field_v1(text,text) from public,anon,authenticated,service_role;

alter table public.rm_questoes add column equipment_field text;
alter table public.rm_questoes add constraint rm_form_equipment_field_check
 check(equipment_field is null or rm_private.form_equipment_field_v1(equipment_field,tipo::text));
create unique index rm_questoes_equipment_field_once on public.rm_questoes(form_id,equipment_field) where equipment_field is not null;

do $migration$
declare
 source text := pg_get_functiondef('public.rm_web_form_source_snapshot_v1(uuid)'::regprocedure);
 validator text := pg_get_functiondef('rm_private.validate_form_template_content(jsonb,boolean)'::regprocedure);
 publisher text := pg_get_functiondef('rm_private.web_mutate_form_template_core_v1(uuid,text,jsonb)'::regprocedure);
 snapshot_anchor constant text := $s$'colaborador_filtro_perfil',q.colaborador_filtro_perfil,$s$;
 validator_keys constant text := $s$'colaborador_filtro_perfil','items'))$s$;
 validator_type constant text := $s$    perform (q->>'tipo')::public.rm_tipo_questao_enum;$s$;
 columns_anchor constant text := 'obrigatorio,colaborador_filtro_perfil)';
 values_anchor constant text := $s$(q->>'colaborador_filtro_perfil')::public.rm_perfil_usuario_enum);$s$;
begin
 if strpos(source,snapshot_anchor)=0 or strpos(validator,validator_keys)=0 or strpos(validator,validator_type)=0
  or strpos(publisher,columns_anchor)=0 or strpos(publisher,values_anchor)=0 then
   raise exception 'O contrato do editor de formulários mudou.';
 end if;
 execute replace(source,snapshot_anchor,snapshot_anchor||$s$'equipment_field',q.equipment_field,$s$);
 validator:=replace(validator,validator_keys,$s$'colaborador_filtro_perfil','items','equipment_field'))$s$);
 execute replace(validator,validator_type,$s$
    if q ? 'equipment_field' and (jsonb_typeof(q->'equipment_field') not in ('string','null')
      or (q->>'equipment_field' is not null and (
        not rm_private.form_equipment_field_v1(q->>'equipment_field',q->>'tipo')
        or (select count(*) from jsonb_array_elements(p_content->'questions') other
          where other->>'equipment_field'=q->>'equipment_field') > 1))) then
      raise exception 'Vínculo de equipamento inválido ou repetido.' using errcode='22023';
    end if;
$s$||validator_type);
 execute replace(replace(publisher,columns_anchor,'obrigatorio,colaborador_filtro_perfil,equipment_field)'),
   values_anchor,$s$(q->>'colaborador_filtro_perfil')::public.rm_perfil_usuario_enum,q->>'equipment_field');$s$);
end
$migration$;

create table rm_private.form_equipment_events (
  id bigint generated always as identity primary key,
  projeto_id uuid not null, equipamento_id uuid not null, form_id uuid not null, record_id uuid not null,
  answer_id uuid not null, actor_id uuid not null, field text not null,
  before_value text, after_value text, submitted_value text not null,
  submitted_value_sha256 bytea not null check(octet_length(submitted_value_sha256)=32),
  outcome text not null check(outcome in ('applied','conflict')),
  created_at timestamptz not null default clock_timestamp(),
  unique(record_id,field,submitted_value_sha256)
);
create index form_equipment_events_history on rm_private.form_equipment_events(equipamento_id,created_at desc);
alter table rm_private.form_equipment_events enable row level security;
revoke all on rm_private.form_equipment_events from public,anon,authenticated,service_role;

create function rm_private.apply_completed_form_equipment_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  submission public.rm_registros_formulario;
  equipment public.rm_equipamentos;
  entry record;
  current_value text;
  candidate text;
  unit text;
  actor uuid;
  decision text;
  event_id bigint;
begin
  if tg_op='UPDATE' and old.preenchido=new.preenchido and old.status=new.status
    and old.data_conclusao is not distinct from new.data_conclusao then return null; end if;
  select r.* into submission from public.rm_registros_formulario r
  join public.rm_forms form on form.id=r.form_id
  join public.rm_form_template_versions version on version.form_id=form.id and version.draft_id is not null
  where r.id=new.id and r.preenchido and r.sync_source='supabase' and r.data_conclusao is not null
    and (r.status='aprovado' or (not form.usa_aprovacao and r.status='em_an_lise'))
    and exists(select 1 from public.rm_questoes q where q.form_id=r.form_id and q.equipment_field is not null)
    and exists(select 1 from rm_private.mobile_mutation_receipts receipt
      where receipt.client_submission_id=r.client_submission_id and receipt.operator_id=r.identidade_user_id
        and receipt.rpc_name='rm_submit_form_inspection_v1' and receipt.result->>'registro_formulario_id'=r.id::text);
  if not found then return null; end if;
  actor:=coalesce(case when submission.status='aprovado' then submission.avaliador_user_id end,submission.identidade_user_id);
  if actor is null then return null; end if;

  -- Use the same project lock as the editor and receipt writers.
  perform pg_advisory_xact_lock(hashtextextended(submission.projeto_id::text,11));
  select e.* into equipment from public.rm_projetos p
    join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
    where p.id=submission.projeto_id and not exists (
      select 1 from public.rm_projetos other where other.equipamento_id=e.id and other.id<>p.id)
    and exists(select 1 from public.rm_celulas_projeto route where route.projeto_id=p.id and route.celula_id=submission.celula_id
      and not route.retirada and submission.form_id=any(route.forms_ids))
    for no key update of p,e;
  if not found then return null; end if;

  for entry in select a.id,q.equipment_field,q.tipo,q.dimensoes,a.resposta
    from public.rm_respostas a join public.rm_questoes q on q.id=a.questao_id and q.form_id=submission.form_id
    where a.registro_formulario_id=submission.id and rm_private.form_equipment_field_v1(q.equipment_field,q.tipo::text)
      and (a.tipo is null or a.tipo=q.tipo)
    order by q.equipment_field
  loop
    candidate:=regexp_replace(entry.resposta,'^[[:space:]]+|[[:space:]]+$','','g');
    if candidate is null or lower(candidate) in ('','n/a','n.a.','n.a','na','não se aplica','nao se aplica','-','—')
      or char_length(candidate)>2000 then continue; end if;
    if entry.tipo='numero' and candidate !~ '^[+-]?[0-9]{1,18}([.,][0-9]{1,12})?$' then continue; end if;
    if entry.dimensoes is not null and candidate ~ '^[+-]?[0-9]+([.,][0-9]+)?$' then
      select coalesce(o.attributes->>'simbolo',o.bubble_display) into unit from public.rm_option_sets o
        where o.option_set_key='dimensoes' and o.option_key=entry.dimensoes::text;
      if unit is null then continue; end if;
      candidate:=candidate||' '||unit;
    end if;
    current_value:=to_jsonb(equipment)->>entry.equipment_field;
    if btrim(current_value)=candidate then continue; end if;
    decision:=case when coalesce(current_value,'') !~ '[^[:space:]]' and not exists (
      select 1 from rm_private.equipment_change_events prior
        where prior.equipamento_id=equipment.id and entry.equipment_field=any(prior.changed_fields)
    ) then 'applied' else 'conflict' end;
    insert into rm_private.form_equipment_events (projeto_id,equipamento_id,form_id,record_id,answer_id,actor_id,
      field,before_value,after_value,submitted_value,submitted_value_sha256,outcome)
    values (submission.projeto_id,equipment.id,submission.form_id,submission.id,entry.id,actor,entry.equipment_field,
      current_value,case when decision='applied' then candidate else current_value end,candidate,sha256(convert_to(candidate,'UTF8')),decision)
    on conflict(record_id,field,submitted_value_sha256) do nothing returning id into event_id;
    if event_id is not null and decision='applied' then
      execute format('update public.rm_equipamentos set %I=$1,updated_at=clock_timestamp() where id=$2',entry.equipment_field)
      using candidate,equipment.id;
    end if;
  end loop;
  return null;
end
$$;
revoke all on function rm_private.apply_completed_form_equipment_v1() from public,anon,authenticated,service_role;

create constraint trigger rm_sync_completed_form_equipment
 after insert or update of preenchido,status,data_conclusao on public.rm_registros_formulario
 deferrable initially deferred for each row execute function rm_private.apply_completed_form_equipment_v1();
commit;
