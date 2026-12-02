begin;
set local lock_timeout='5s';

create table rm_private.project_photo_covers (
 project_id uuid primary key references public.rm_projetos(id) on delete cascade,
 photo_id uuid not null references public.rm_fotos(id) on delete cascade,
 selected_by uuid not null,
 selected_at timestamptz not null default clock_timestamp()
);
create index project_photo_covers_photo_idx on rm_private.project_photo_covers(photo_id);
alter table rm_private.project_photo_covers enable row level security;
revoke all on rm_private.project_photo_covers from public,anon,authenticated,service_role;

create function rm_private.project_cover_photo_visible_v1(p_photo public.rm_fotos,p_project uuid,p_office uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(p_photo.projeto_id=p_project and not p_photo.lixeira
  and p_photo.foto_url like 'https://%' and char_length(p_photo.foto_url)<=2048
  and (p_photo.celula_id is null or rm_private.workshop_cell_owned_v1(p_photo.celula_id,p_office))
  and (p_photo.celula_projeto_id is null or exists(select 1 from public.rm_celulas_projeto a
   where a.id=p_photo.celula_projeto_id and a.projeto_id=p_project
    and rm_private.workshop_cell_owned_v1(a.celula_id,p_office)
    and (p_photo.celula_id is null or p_photo.celula_id=a.celula_id))),false)
$$;
revoke all on function rm_private.project_cover_photo_visible_v1(public.rm_fotos,uuid,uuid) from public,anon,authenticated,service_role;

create function public.rm_set_mobile_project_photo_cover_v1(p_auth_user_id uuid,p_session_id uuid,p_operator_token text,
 p_workshop_context jsonb,p_cell_id uuid,p_project_id uuid,p_photo_id uuid)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare actor uuid; office uuid;
begin
 select i.operator_subject into actor from rm_private.online_operator_identity_v1(p_auth_user_id,p_session_id,p_operator_token) i;
 if actor is null then raise exception 'Identifique novamente o operador.' using errcode='28000';end if;
 office:=rm_private.online_workshop_context_v1(p_workshop_context,p_auth_user_id,actor);
 if office is null or p_project_id is null or p_photo_id is null
  or not rm_private.workshop_cell_owned_v1(p_cell_id,office) or not rm_private.operator_can_access_cell(actor,p_cell_id) then
  raise exception 'Projeto ou foto indisponível para esta célula.' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,11));
 if not rm_private.workshop_project_owned_v1(p_project_id,office)
  or not rm_private.workshop_cell_owned_v1(p_cell_id,office) or not rm_private.operator_can_access_cell(actor,p_cell_id)
  or not exists(select 1 from public.rm_celulas_projeto a where a.projeto_id=p_project_id and a.celula_id=p_cell_id
   and (a.visibilidade or a.status='finalizado') and not a.retirada) then
  raise exception 'Projeto ou foto indisponível para esta célula.' using errcode='42501';
 end if;
 perform rm_private.assert_cell_work_writable_v1(p_project_id,p_cell_id,null);
 perform 1 from public.rm_fotos f where f.id=p_photo_id and rm_private.project_cover_photo_visible_v1(f,p_project_id,office) for share;
 if not found then raise exception 'Projeto ou foto indisponível para esta célula.' using errcode='42501';end if;
 insert into rm_private.project_photo_covers as cover(project_id,photo_id,selected_by)
 values(p_project_id,p_photo_id,actor)
 on conflict(project_id) do update set photo_id=excluded.photo_id,selected_by=excluded.selected_by,selected_at=excluded.selected_at
 where cover.photo_id is distinct from excluded.photo_id;
 return jsonb_build_object('workshop_id',office,'operator_id',actor,'cell_id',p_cell_id,'project_id',p_project_id,'photo_id',p_photo_id);
end
$$;
revoke all on function public.rm_set_mobile_project_photo_cover_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.rm_set_mobile_project_photo_cover_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid) to service_role;

-- Keep the existing frontal-image contract for the operational portal.
do $cache$
declare
 definition text:=replace(pg_get_functiondef('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)'::regprocedure),chr(13),'');
 old_projection text:='select p.*,photo.foto_url front_photo_url,stages.approved_count';
 old_join text:='   ) photo on true';
 old_snapshot text:=$row$'rm_projetos',jsonb_build_array(to_jsonb(project))$row$;
 old_modes text:=$modes$p_mode not in('list','project'$modes$;
 old_envelope text:=$mode$'mode',p_mode);$mode$;
 old_columns text:=$columns$array['position','equipment_type']$columns$;
begin
 if cardinality(string_to_array(definition,old_projection))<>2
  or cardinality(string_to_array(definition,old_join))<>2
  or cardinality(string_to_array(definition,old_snapshot))<>2
  or cardinality(string_to_array(definition,old_modes))<>2
  or cardinality(string_to_array(definition,old_envelope))<>2
  or cardinality(string_to_array(definition,old_columns))<>2
  or cardinality(string_to_array(definition,$mode$p_mode='list'$mode$))<>3
  or cardinality(string_to_array(definition,$mode$p_mode<>'list'$mode$))<>2 then
  raise exception 'Unexpected mobile project cache contract';
 end if;
 definition:=replace(definition,old_modes,$modes$p_mode not in('list','list_cover','project'$modes$);
 definition:=replace(definition,$mode$p_mode='list'$mode$,$mode$p_mode in('list','list_cover')$mode$);
 definition:=replace(definition,$mode$p_mode<>'list'$mode$,$mode$p_mode not in('list','list_cover')$mode$);
 definition:=replace(definition,old_envelope,$mode$'mode',case when p_mode='list_cover' then 'list' else p_mode end);$mode$);
 definition:=replace(definition,old_columns,$columns$(case when p_mode='list_cover' then array['position','equipment_type']
  else array['position','equipment_type','cover_photo_url'] end)$columns$);
 definition:=replace(definition,old_projection,
  'select p.*,photo.foto_url front_photo_url,coalesce(cover.foto_url,photo.foto_url) cover_photo_url,stages.approved_count');
 definition:=replace(definition,old_join,$join$   ) photo on true
   left join rm_private.project_photo_covers selected on p_mode='list_cover' and selected.project_id=p.project_id
   left join lateral (
    select f.foto_url from public.rm_fotos f
    where p_mode='list_cover' and f.projeto_id=p.project_id and not f.lixeira
     and (f.id=selected.photo_id or photo.foto_url is null)
     and rm_private.project_cover_photo_visible_v1(f,p.project_id,office_id)
    order by (f.id=selected.photo_id) desc nulls last,coalesce(f.numero,0),f.id limit 1
   ) cover on true$join$);
 definition:=replace(definition,old_snapshot,$row$'rm_projetos',jsonb_build_array(to_jsonb(project)
   ||case when p_mode in('gallery','offline') then jsonb_build_object('foto_capa_id',(
    select selected.photo_id from rm_private.project_photo_covers selected
     join public.rm_fotos f on f.id=selected.photo_id
    where selected.project_id=project.id and rm_private.project_cover_photo_visible_v1(f,project.id,office_id)
   )) else '{}'::jsonb end)$row$);
 execute definition;
end
$cache$;

-- A finalized allocation remains readable in the cell list. Let its photo
-- use the same private reader without changing access to other file types.
do $media$
declare
 definition text:=replace(pg_get_functiondef('public.rm_mobile_workshop_media_v1(uuid,uuid,text,jsonb,text[])'::regprocedure),chr(13),'');
 visible_project text:='exists(select 1 from visible_projects p where p.id=f.projeto_id)';
begin
 if cardinality(string_to_array(definition,visible_project))<>2 then raise exception 'Unexpected photo media contract';end if;
 execute replace(definition,visible_project,$photo$(exists(select 1 from visible_projects p where p.id=f.projeto_id)
    or (rm_private.workshop_project_owned_v1(f.projeto_id,office_id) and exists(
     select 1 from public.rm_celulas_projeto a join visible_cells c on c.cell_id=a.celula_id
     where a.projeto_id=f.projeto_id and not a.retirada and a.status='finalizado')))$photo$);
end
$media$;

notify pgrst,'reload schema';
commit;
