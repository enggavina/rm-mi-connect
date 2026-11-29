begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- The same snapshot seeds the project page and answers later polls. Only a
-- fingerprint leaves the database. Use the existing project indexes and the
-- same visibility predicates as the project detail reads.
create function rm_private.workshop_project_live_v1(p_args jsonb,p_office uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 pid uuid;
 tab text:=p_args->>'tab';
 planning boolean;
 selected_only boolean;
 project_version timestamptz;
 equipment_id uuid;
 customer_id uuid;
 equipment_version timestamptz;
 customer_version timestamptz;
 allocation_state jsonb;
 area_state jsonb;
begin
 if p_office is null or jsonb_typeof(p_args) is distinct from 'object'
  or (p_args-array['id','tab','planning','selected_only'])<>'{}'::jsonb
  or jsonb_typeof(p_args->'id') is distinct from 'string'
  or jsonb_typeof(p_args->'tab') is distinct from 'string'
  or tab not in('informacoes','roteiro','planejamento','formularios','fotos','comentarios')
  or jsonb_typeof(p_args->'planning') is distinct from 'boolean'
  or jsonb_typeof(p_args->'selected_only') is distinct from 'boolean' then
  raise exception 'Consulta de atualização inválida.' using errcode='22023';
 end if;
 pid:=(p_args->>'id')::uuid;
 planning:=(p_args->>'planning')::boolean;
 selected_only:=(p_args->>'selected_only')::boolean;
 if (tab in('roteiro','planejamento') and not planning) or (tab<>'fotos' and selected_only) then
  raise exception 'Consulta de atualização inválida.' using errcode='22023';
 end if;

 select p.updated_at,p.equipamento_id,p.cliente_id into project_version,equipment_id,customer_id
 from public.rm_projetos p where p.id=pid and rm_private.workshop_project_owned_v1(p.id,p_office);
 if not found then return null;end if;
 select c.updated_at into customer_version from public.rm_clientes c where c.id=customer_id
  and rm_private.workshop_read_visible_v1('client',c.id,p_office);

 if planning then
  select jsonb_build_array(count(*) filter(where a.retirada),count(*) filter(where not a.retirada),
   case when tab in('roteiro','planejamento') then bit_xor(hashtextextended(a.id::text||':'||extract(epoch from a.updated_at)::text,0)) end)
  into allocation_state from public.rm_celulas_projeto a where a.projeto_id=pid
   and rm_private.workshop_cell_owned_v1(a.celula_id,p_office);
 end if;

 case tab
 when 'informacoes' then
  select e.updated_at into equipment_version from public.rm_equipamentos e where e.id=equipment_id and e.projeto_id=pid;
 when 'formularios' then
  select jsonb_build_array(count(*),bit_xor(hashtextextended(r.id::text||':'||extract(epoch from r.updated_at)::text,0)))
  into area_state from public.rm_registros_formulario r where r.projeto_id=pid
   and (r.celula_id is null or rm_private.workshop_cell_owned_v1(r.celula_id,p_office))
   and rm_private.workshop_read_visible_v1('form_model',r.form_id,p_office);
 when 'fotos' then
  select jsonb_build_array(count(*),bit_xor(hashtextextended(f.id::text||':'||extract(epoch from f.updated_at)::text,0)))
  into area_state from public.rm_fotos f where f.projeto_id=pid and not f.lixeira
   and nullif(f.foto_url,'') is not null and (not selected_only or f.selecao_relatorio)
   and (f.celula_id is null or rm_private.workshop_cell_owned_v1(f.celula_id,p_office))
   and (f.celula_projeto_id is null or exists(select 1 from public.rm_celulas_projeto a where a.id=f.celula_projeto_id
    and a.projeto_id=pid and rm_private.workshop_cell_owned_v1(a.celula_id,p_office)));
 when 'comentarios' then
  select jsonb_build_array(count(*),bit_xor(hashtextextended(c.id::text||':'||extract(epoch from c.updated_at)::text,0)))
  into area_state from public.rm_comentarios c where c.projeto_id=pid
   and (c.celula_id is null or rm_private.workshop_cell_owned_v1(c.celula_id,p_office));
 else null;
 end case;

 return to_jsonb(encode(sha256(convert_to(jsonb_build_array(p_office,pid,tab,planning,selected_only,
  extract(epoch from project_version),extract(epoch from equipment_version),extract(epoch from customer_version),allocation_state,area_state)::text,'UTF8')),'hex'));
exception when invalid_text_representation then
 raise exception 'Consulta de atualização inválida.' using errcode='22023';
end
$$;
revoke all on function rm_private.workshop_project_live_v1(jsonb,uuid) from public,anon,authenticated,service_role;

do $extend$
declare
 issuer text:=pg_get_functiondef('public.rm_sso_workshop_read_permit_v1(text,uuid,text,jsonb,jsonb)'::regprocedure);
 reader text:=pg_get_functiondef('public.rm_web_workshop_read_v1(uuid,text,jsonb)'::regprocedure);
 detail text:=pg_get_functiondef('rm_private.workshop_project_detail_v1(jsonb,uuid)'::regprocedure);
 allowed constant text:='''project_equipment_type'',''android_protocol'')';
 dispatch constant text:='  else rm_private.workshop_read_data_v1(p_resource,p_args,permit.workshop_id)';
 detail_keys constant text:='p_args-flags-array[''id'',''photo_page'']';
 detail_return constant text:=' return result;';
 constraint_definition text;
begin
 if array_length(string_to_array(issuer,allowed),1) is distinct from 2
  or array_length(string_to_array(reader,dispatch),1) is distinct from 2
  or array_length(string_to_array(detail,detail_keys),1) is distinct from 2
  or array_length(string_to_array(detail,detail_return),1) is distinct from 2 then
  raise exception 'Unexpected project update read contract';
 end if;
 select pg_get_constraintdef(oid) into strict constraint_definition from pg_constraint
 where conrelid='rm_private.workshop_read_permits'::regclass and conname='workshop_read_permits_resource_check';
 alter table rm_private.workshop_read_permits drop constraint workshop_read_permits_resource_check;
 execute 'alter table rm_private.workshop_read_permits add constraint workshop_read_permits_resource_check check (('||
  substring(constraint_definition from 8 for char_length(constraint_definition)-8)||') or resource=''project_live'')';
 execute replace(issuer,allowed,left(allowed,-1)||',''project_live'')');
 execute replace(reader,dispatch,$query$  when 'project_live' then rm_private.workshop_project_live_v1(p_args,permit.workshop_id)
$query$||dispatch);
 detail:=replace(detail,detail_keys,'p_args-flags-array[''id'',''photo_page'',''live_tab'']');
 execute replace(detail,detail_return,$query$ if p_args ? 'live_tab' then
  if (p_args->>'live_tab'='formularios' and p_args->'forms' is distinct from 'true'::jsonb)
   or (p_args->>'live_tab'='fotos' and p_args->'photos' is distinct from 'true'::jsonb)
   or (p_args->>'live_tab'='comentarios' and p_args->'history' is distinct from 'true'::jsonb) then
   raise exception 'Consulta de atualização inválida.' using errcode='22023';
  end if;
  result:=result||jsonb_build_object('liveVersion',rm_private.workshop_project_live_v1(jsonb_build_object(
   'id',pid,'tab',p_args->'live_tab','planning',p_args->'planning',
   'selected_only',p_args->>'live_tab'='fotos' and p_args->'selected_only'='true'::jsonb),p_office));
 end if;
$query$||detail_return);
end
$extend$;

notify pgrst,'reload schema';
commit;
