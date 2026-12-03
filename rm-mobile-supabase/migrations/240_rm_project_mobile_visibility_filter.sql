begin;
set local lock_timeout='5s';

-- Classification mirrors the Native catalog. Retired allocations are unavailable,
-- and finalised allocations remain consultable even with the visibility flag off.
create function public.rm_project_mobile_visibility_v1(p_project uuid,p_cell uuid,p_cells uuid[] default null)
returns text language sql stable security invoker set search_path='' as $$
 select case
  when count(*) filter(where eligible is true)>0 and count(*) filter(where eligible is false)>0 then 'mixed'
  when count(*) filter(where eligible is true)>0 then 'visible'
  when count(*)=0 or count(*) filter(where eligible is null)>0 then 'unconfigured'
  else 'hidden' end
 from (
  select case when a.retirada then false when a.retirada is false then a.visibilidade or a.status='finalizado' end as eligible
  from public.rm_celulas_projeto a where a.projeto_id=p_project
   and (p_cell is null or a.celula_id=p_cell) and (p_cells is null or a.celula_id=any(p_cells))
 ) allocations
$$;
revoke all on function public.rm_project_mobile_visibility_v1(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.rm_project_mobile_visibility_v1(uuid,uuid,uuid[]) to authenticated;

-- In an installation using the legacy login, preserve RLS and all list filters.
create function public.rm_legacy_project_visibility_list_v1(p_search text,p_status text,p_client uuid,p_cell uuid,p_page integer,p_visibility text,p_extra jsonb default '{}'::jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
 with candidates as materialized (
   select p.id,p.numero,p.nome,p.cliente_id,p.cliente_nome_exportacao,p.status_pcp,p.data_prevista_final,p.updated_at,p.data_real_de_entrega,
    coalesce(nullif(e.descricao,''),nullif(p.descricao_equipamento,'')) descricao_equipamento_exibicao,
    public.rm_project_mobile_visibility_v1(p.id,p_cell) mobile_visibility
   from public.rm_projetos p left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
   where (p_status is null or p.status_pcp::text=p_status) and (p_client is null or p.cliente_id=p_client)
     and (p_extra->>'type' is null or p.tipo_equipamento_id=(p_extra->>'type')::uuid)
     and (p_extra->>'from' is null or coalesce(p.chegada_do_equipamento,p.created_at)>=(p_extra->>'from')::date::timestamp at time zone 'America/Sao_Paulo')
     and (p_extra->>'until' is null or coalesce(p.chegada_do_equipamento,p.created_at)<((p_extra->>'until')::date+1)::timestamp at time zone 'America/Sao_Paulo')
     and (p_extra->>'due' is null or p.data_prevista_final<((p_extra->>'due')::date+1)::timestamp at time zone 'America/Sao_Paulo')
     and (p_cell is null or exists(select 1 from public.rm_celulas_projeto a where a.projeto_id=p.id and a.celula_id=p_cell and not a.retirada))
     and (coalesce(p_search,'')='' or exists(select 1 from unnest(array[p.numero,p.nome,p.cliente_nome_exportacao,p.descricao_equipamento,e.descricao]) t
        where strpos(lower(t),lower(left(p_search,100)))>0))
 ), filtered as materialized (
  select * from candidates where p_visibility is null or mobile_visibility=p_visibility or (p_visibility='visible' and mobile_visibility='mixed')
 ), paginated as (
  select filtered.*, row_number() over(order by
    case when p_extra->>'sort'='number' then numero end asc nulls last,
    case when p_extra->>'sort'='deadline' then data_prevista_final end asc nulls last,
    updated_at desc,id) as list_position from filtered order by list_position offset (greatest(least(coalesce(p_page,1),10000),1)-1)*25 limit 25
 )
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(x)-'list_position' order by list_position) from paginated x),'[]'::jsonb),
  'total',(select count(*) from filtered),'page',greatest(least(coalesce(p_page,1),10000),1),'pageSize',25,
  'types',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'nome',nome) order by nome,id),'[]')
    from public.rm_tipos_equipamento))
$$;
revoke all on function public.rm_legacy_project_visibility_list_v1(text,text,uuid,uuid,integer,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_legacy_project_visibility_list_v1(text,text,uuid,uuid,integer,text,jsonb) to authenticated;

do $migration$
declare
 signature constant regprocedure:='rm_private.workshop_project_read_data_v1(text,jsonb,uuid)'::regprocedure;
 definition text:=replace(pg_get_functiondef(signature),chr(13),'');
 label_selector constant text:=$s$    client_filter := (p_args->>'client')::uuid;$s$;
 project_columns constant text:=$s$        p.descricao_equipamento,p.status_pcp,p.data_prevista_final,p.updated_at,p.data_real_de_entrega
      from public.rm_projetos p$s$;
 pagination constant text:=$s$      select * from visible_projects order by updated_at desc,id offset start_at limit 25$s$;
 output_columns constant text:=$s$        'status_pcp',p.status_pcp,'data_prevista_final',p.data_prevista_final,'updated_at',p.updated_at,'data_real_de_entrega',p.data_real_de_entrega$s$;
begin
 if strpos(definition,label_selector)=0 or strpos(definition,project_columns)=0 or strpos(definition,pagination)=0 or strpos(definition,output_columns)=0 then
  raise exception 'Project list contract changed';
 end if;
 definition:=replace(definition,'  term text;','  term text; mobile_filter text; office_cells uuid[]; extra jsonb; sort_order text;');
 definition:=replace(definition,'  required := case p_resource',$s$  if p_resource='project_list' then
    extra:=coalesce(p_args->'extra','{}');
    if jsonb_typeof(extra)<>'object' or extra-array['type','from','until','due','sort']<>'{}'::jsonb
      or coalesce(extra->>'sort','updated') not in ('updated','number','deadline') then
      raise exception 'Filtros complementares inválidos.' using errcode='22023';
    end if;
    p_args:=p_args-'extra';
    sort_order:=extra->>'sort';
  end if;
  if p_resource='project_list' and p_args?'mobile_visibility' then
    if jsonb_typeof(p_args->'mobile_visibility') not in ('null','string')
     or coalesce(p_args->>'mobile_visibility','visible') not in ('visible','hidden') then
     raise exception 'Visibilidade no Mobile inválida.' using errcode='22023';
    end if;
    mobile_filter:=p_args->>'mobile_visibility';
    p_args:=p_args-'mobile_visibility';
  end if;
  required := case p_resource$s$);
 definition:=replace(definition,label_selector,label_selector||$s$
    select array(select c.cell_id from rm_private.workshop_cell_ownership c where c.workshop_id=p_office) into office_cells;$s$);
 definition:=replace(definition,project_columns,project_columns||$s$
      cross join lateral (select public.rm_project_mobile_visibility_v1(p.id,cell_filter,office_cells) as mobile_visibility) m$s$);
 definition:=replace(definition,'where rm_private.workshop_project_owned_v1(p.id,p_office)
        and (status_filter',$s$where rm_private.workshop_project_owned_v1(p.id,p_office)
        and (mobile_filter is null or m.mobile_visibility=mobile_filter or (mobile_filter='visible' and m.mobile_visibility='mixed'))
        and (extra->>'type' is null or (p.tipo_equipamento_id=(extra->>'type')::uuid
          and rm_private.workshop_read_visible_v1('equipment_type',p.tipo_equipamento_id,p_office)))
        and (extra->>'from' is null or coalesce(p.chegada_do_equipamento,p.created_at)>=(extra->>'from')::date::timestamp at time zone 'America/Sao_Paulo')
        and (extra->>'until' is null or coalesce(p.chegada_do_equipamento,p.created_at)<((extra->>'until')::date+1)::timestamp at time zone 'America/Sao_Paulo')
        and (extra->>'due' is null or p.data_prevista_final<((extra->>'due')::date+1)::timestamp at time zone 'America/Sao_Paulo')
        and (status_filter$s$);
 definition:=replace(definition,pagination,$s$      select visible_projects.*, row_number() over(order by
        case when sort_order='number' then numero end asc nulls last,
        case when sort_order='deadline' then data_prevista_final end asc nulls last,
        updated_at desc,id) as list_position from visible_projects order by list_position offset start_at limit 25$s$);
 definition:=replace(definition,') order by p.updated_at desc,p.id) from paginated p',') order by p.list_position) from paginated p');
 definition:=replace(definition,$s$      'total',(select count(*) from visible_projects),$s$,$s$
      'types', (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome) order by t.nome,t.id),'[]')
        from public.rm_tipos_equipamento t where rm_private.workshop_read_visible_v1('equipment_type',t.id,p_office)),
      'total',(select count(*) from visible_projects),$s$);
 definition:=replace(definition,output_columns,output_columns||$s$,
        'mobile_visibility',public.rm_project_mobile_visibility_v1(p.id,cell_filter,office_cells)$s$);
 execute definition;
end
$migration$;
notify pgrst,'reload schema';
commit;
