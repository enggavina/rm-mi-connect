begin;
set local lock_timeout='5s';

create function rm_private.project_gallery_v1(p_project uuid,p_office uuid,p_page integer,p_selected boolean,p_filters jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 requested uuid[];
 office_cells uuid[];
 include_unknown boolean;
 photo_order text;
begin
 if p_page is null or p_page not between 1 and 10000 or p_selected is null or jsonb_typeof(p_filters) is distinct from 'object'
  or p_filters-array['order','cells','unknown']<>'{}'::jsonb
  or jsonb_typeof(p_filters->'cells') is distinct from 'array'
  or jsonb_typeof(p_filters->'unknown') is distinct from 'boolean'
  or jsonb_array_length(p_filters->'cells')>100 then
   raise exception 'Filtros da galeria inválidos.' using errcode='22023';
 end if;
 photo_order:=p_filters->>'order';
 if photo_order is null or photo_order not in ('flow','reverse','oldest','newest','sequence','selected') then
   raise exception 'Ordenação da galeria inválida.' using errcode='22023';
 end if;
 requested:=array(select value::uuid from jsonb_array_elements_text(p_filters->'cells') value);
 include_unknown:=(p_filters->>'unknown')::boolean;
 if p_office is not null then
  if not rm_private.workshop_project_owned_v1(p_project,p_office) then return null; end if;
  office_cells:=array(select o.cell_id from rm_private.workshop_cell_ownership o where o.workshop_id=p_office);
 end if;
 if not exists(select 1 from public.rm_projetos p where p.id=p_project) then return null; end if;

 return (
  with allocations as materialized (
   select a.id,a.celula_id,c.nome,a.indice,a.retirada,
     count(*) filter(where not a.retirada) over(partition by a.indice) as same_position
   from public.rm_celulas_projeto a join public.rm_celulas c on c.id=a.celula_id
   where a.projeto_id=p_project and (office_cells is null or c.id=any(office_cells))
  ), owned as materialized (
   select f.id,f.projeto_id,f.categoria_foto,f.titulo,f.legenda,f.numero,f.selecao_relatorio,
     f.created_at,f.updated_at,f.created_by_user_id,
     case when p_office is null then f.foto_url end as legacy_url,
     case when f.celula_projeto_id is not null and linked.id is null then 'missing_allocation'
       when f.celula_id is not null and linked.id is not null and f.celula_id<>linked.celula_id then 'conflicting_cell'
       when coalesce(f.celula_id,linked.celula_id) is null then 'missing_cell' end as issue,
     coalesce(f.celula_id,linked.celula_id) as candidate_cell
   from public.rm_fotos f left join allocations linked on linked.id=f.celula_projeto_id
   where f.projeto_id=p_project and not f.lixeira and nullif(f.foto_url,'') is not null
     and (office_cells is null or f.celula_id is null or f.celula_id=any(office_cells))
     and (p_office is null or f.celula_projeto_id is null or linked.id is not null)
  ), gallery as materialized (
   select f.*,c.id as origin_id,c.nome as origin_name,a.indice as cell_index,
     case when c.id is null then 'unknown'
          when a.id is null or a.retirada then 'historical'
          when a.indice is null or a.indice<=0 then 'unpositioned'
          else 'route' end as origin_group
   from owned f left join public.rm_celulas c on f.issue is null and c.id=f.candidate_cell
   left join allocations a on a.celula_id=c.id
  ), counts as materialized (
   select origin_id,count(*) as amount from gallery group by origin_id
  ), option_ids as (
   select celula_id as id from allocations where not retirada
   union select origin_id from counts where origin_id is not null
  ), filtered as materialized (
   select * from gallery
   where (not p_selected or selecao_relatorio)
     and (cardinality(requested)=0 and not include_unknown or origin_id=any(requested)
       or (include_unknown and origin_id is null))
  ), group_counts as materialized (
   select origin_id,count(*) as amount from filtered group by origin_id
  ), ordered as (
   select f.*,row_number() over(order by
     case when photo_order='selected' then f.selecao_relatorio end desc,
     case when photo_order in ('flow','reverse') then case f.origin_group
       when 'route' then 0 when 'unpositioned' then 1 when 'historical' then 2 else 3 end end,
     case when photo_order='flow' and f.origin_group='route' then f.cell_index end,
     case when photo_order='reverse' and f.origin_group='route' then f.cell_index end desc,
     case when photo_order in ('flow','reverse') then f.origin_id end,
     case when photo_order in ('sequence','selected') then f.numero end nulls last,
     case when photo_order='newest' then f.created_at end desc,
     case when photo_order in ('flow','reverse','oldest') then f.created_at end,
     f.id) as display_position
   from filtered f
   order by display_position
   offset (p_page-1)*24 limit 24
  )
  select jsonb_build_object(
   'photos',coalesce((select jsonb_agg(jsonb_build_object(
    'id',g.id,'projeto_id',g.projeto_id,'celula_id',g.origin_id,'origin_name',g.origin_name,
    'origin_group',g.origin_group,'route_position',case when g.origin_group='route' then g.cell_index end,
    'group_total',k.amount,'titulo',g.titulo,'legenda',g.legenda,'categoria_foto',g.categoria_foto,
    'selecao_relatorio',g.selecao_relatorio,'created_at',g.created_at,'updated_at',g.updated_at,
    'author',u.nome,'foto_url',g.legacy_url) order by g.display_position)
    from ordered g left join public.rm_users u on u.id=g.created_by_user_id
    join group_counts k on k.origin_id is not distinct from g.origin_id),'[]'::jsonb),
   'photoTotal',(select count(*) from filtered),'photoPage',p_page,'photoPageSize',24,
   'photoGallery',jsonb_build_object(
    'total',(select count(*) from gallery),
    'selected',(select count(*) from gallery where selecao_relatorio),
    'unknown',(select coalesce(sum(amount),0) from counts where origin_id is null),
    'conflicts',(select count(*) from gallery where issue='conflicting_cell'),
    'ambiguousPositions',(select count(*) from allocations where not retirada and indice>0 and same_position>1),
    'cells',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.nome,
      'count',coalesce(k.amount,0),'historical',a.id is null or a.retirada)
      order by a.retirada is distinct from false,a.indice nulls last,c.nome,c.id)
     from option_ids o join public.rm_celulas c on c.id=o.id
     left join counts k on k.origin_id=o.id left join allocations a on a.celula_id=c.id),'[]'::jsonb)
   )
  )
 );
exception when invalid_text_representation then
 raise exception 'Filtros da galeria inválidos.' using errcode='22023';
end
$$;
revoke all on function rm_private.project_gallery_v1(uuid,uuid,integer,boolean,jsonb) from public,anon,authenticated,service_role;
-- The legacy RPC uses the caller's existing table and row policies.
grant execute on function rm_private.project_gallery_v1(uuid,uuid,integer,boolean,jsonb) to authenticated;

create function public.rm_web_legacy_project_gallery_v1(p_project uuid,p_page integer,p_selected boolean,p_filters jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
 select rm_private.project_gallery_v1(p_project,null,p_page,p_selected,p_filters)
$$;
revoke all on function public.rm_web_legacy_project_gallery_v1(uuid,integer,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_web_legacy_project_gallery_v1(uuid,integer,boolean,jsonb) to authenticated;

do $migration$
declare
 detail text:=replace(pg_get_functiondef('rm_private.workshop_project_detail_v1(jsonb,uuid)'::regprocedure),chr(13),'');
 live text:=replace(pg_get_functiondef('rm_private.workshop_project_live_v1(jsonb,uuid)'::regprocedure),chr(13),'');
begin
 if strpos(detail,$s$p_args-flags-array['id','photo_page','live_tab']$s$)=0
  or strpos(detail,$s$and nullif(f.foto_url,'') is not null and (p_args->'selected_only'$s$)=0
  or strpos(detail,$s$p_args->>'live_tab'='fotos' and p_args->'selected_only'='true'::jsonb$s$)=0
  or strpos(detail,' return result;')=0
  or strpos(live,$s$ when 'fotos' then$s$)=0 then raise exception 'Unexpected project gallery contract'; end if;
 detail:=replace(detail,$s$p_args-flags-array['id','photo_page','live_tab']$s$,$s$p_args-flags-array['id','photo_page','live_tab','gallery']$s$);
 detail:=replace(detail,$s$and nullif(f.foto_url,'') is not null and (p_args->'selected_only'$s$,
  $s$and not (p_args?'gallery') and nullif(f.foto_url,'') is not null and (p_args->'selected_only'$s$);
 detail:=replace(detail,' return result;',$s$ if p_args?'gallery' and p_args->'photos'='true'::jsonb then
  result:=result||rm_private.project_gallery_v1(pid,p_office,photo_page,(p_args->>'selected_only')::boolean,p_args->'gallery');
 end if;
 return result;$s$);
 detail:=replace(detail,$s$p_args->>'live_tab'='fotos' and p_args->'selected_only'='true'::jsonb$s$,
  $s$p_args->>'live_tab'='fotos' and p_args->'selected_only'='true'::jsonb and not (p_args?'gallery')$s$);
 execute detail;
 -- The legacy live query retains the semantics of selected_only. The new
 -- gallery tracks all authorized photos so its cell and report counts stay fresh.
 live:=replace(live,$s$ when 'fotos' then
  select jsonb_build_array$s$,$s$ when 'fotos' then
  select jsonb_build_array(allocation_state,count(*),bit_xor(hashtextextended(
    a.id::text||':'||coalesce(a.indice::text,'')||':'||a.retirada::text||':'||extract(epoch from c.updated_at)::text,0)))
  into allocation_state from public.rm_celulas_projeto a join public.rm_celulas c on c.id=a.celula_id
  where a.projeto_id=pid and rm_private.workshop_cell_owned_v1(c.id,p_office);
  select jsonb_build_array$s$);
 execute live;
end
$migration$;
notify pgrst,'reload schema';
commit;
