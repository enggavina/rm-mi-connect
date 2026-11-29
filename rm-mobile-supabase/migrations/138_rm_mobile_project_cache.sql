begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- A page is a projection; full rows belong only to one authorized project snapshot.
create function public.rm_mobile_workshop_project_cache_v1(p_auth_user_id uuid,p_session_id uuid,p_operator_token text,
 p_workshop_context jsonb,p_mode text,p_cell_id uuid,p_project_id uuid,p_page integer,p_search text,p_status text,p_revision text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 operator_id uuid;
 office_id uuid;
 cell public.rm_celulas;
 project public.rm_projetos;
 allocation public.rm_celulas_projeto;
 equipment public.rm_equipamentos;
 search_key text:=lower(btrim(coalesce(p_search,'')));
 status_key text:=coalesce(p_status,'');
 envelope jsonb;
 payload jsonb;
 tables jsonb;
 version text;
 needs_clients boolean:=false;
 needs_collaborators boolean:=false;
begin
 if p_mode is null or p_mode not in('list','project','forms','gallery','comments','documents','offline') or p_cell_id is null
  or (p_mode='list' and (p_page is null or p_page not between 1 and 10000 or p_revision is not null
   or char_length(search_key)>120 or (p_project_id is not null and (p_page<>1 or search_key<>'' or status_key<>''))
   or (status_key not in('','waiting') and not exists(select 1 from unnest(enum_range(null::public.rm_status_cel_proj_enum)) s where s::text=status_key))))
  or (p_mode<>'list' and (p_project_id is null or p_page is not null or p_search is not null or p_status is not null
   or (p_revision is not null and p_revision !~ '^[a-f0-9]{64}$'))) then
  raise exception 'Consulta de projetos inválida.' using errcode='22023';
 end if;

 select i.operator_subject into operator_id from rm_private.online_operator_identity_v1(p_auth_user_id,p_session_id,p_operator_token) i;
 if operator_id is null then raise exception 'Identificação inválida.' using errcode='28000';end if;
 office_id:=rm_private.online_workshop_context_v1(p_workshop_context,p_auth_user_id,operator_id);
 if office_id is null then raise exception 'Oficina indisponível.' using errcode='42501';end if;
 select c.* into cell from public.rm_celulas c where c.id=p_cell_id
  and rm_private.workshop_cell_owned_v1(c.id,office_id) and rm_private.operator_can_access_cell(operator_id,c.id);
 if not found then return null;end if;
 envelope:=jsonb_build_object('workshop_id',office_id,'operator_id',operator_id,'cell_id',cell.id,'cell_name',cell.nome,'mode',p_mode);

 if p_mode='list' then
  with candidates as materialized (
   select p.id project_id,a.id allocation_id,nullif(coalesce(nullif(p.numero,''),a.numero_projeto),'') number,
    nullif(coalesce(nullif(p.nome,''),nullif(a.tipo_equipamento_nome_export,''),a.escopo_abreviado),'') name,
    coalesce(nullif(c.nome,''),nullif(p.cliente_nome_exportacao,''),nullif(a.cliente_nome_export,''),'Cliente não informado') client,
    coalesce(nullif(p.descricao_equipamento,''),nullif(e.descricao,'')) equipment,
    a.status,a.data_limite deadline,p.updated_at,a.updated_at allocation_updated_at,
    coalesce(a.bloqueada='sim',false) blocked,coalesce(a.posicao,a.indice,0) position,
    a.tipo_equipamento_nome_export equipment_type
   from public.rm_celulas_projeto a join public.rm_projetos p on p.id=a.projeto_id
   left join public.rm_clientes c on c.id=p.cliente_id and rm_private.workshop_read_visible_v1('client',c.id,office_id)
   left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
   where a.celula_id=cell.id and a.visibilidade and not a.retirada
    and rm_private.workshop_project_owned_v1(p.id,office_id)
    and p.data_real_de_entrega is null and p.status_pcp is distinct from 'cancelado' and p.status_pcp is distinct from 'finalizando_para_faturar'
    and (p_project_id is null or p.id=p_project_id)
  ), filtered as materialized (
   select * from candidates c
   where (search_key='' or strpos(lower(concat_ws(' ',c.number,c.client,c.name,c.equipment_type,c.equipment)),search_key)>0)
    and (status_key='' or c.status::text=status_key or (status_key='waiting' and exists(
     select 1 from public.rm_aprovacoes_etapas s where s.projeto_id=c.project_id and s.celula_origem_id=cell.id
      and (s.celula_projeto_id is null or s.celula_projeto_id=c.allocation_id) and s.ativo
      and (s.status is null or s.status='nulo') and rm_private.workshop_stage_owned_v1(s.id,office_id))))
  ), page as materialized (
   select * from filtered order by (status='retornado') desc,position,project_id limit 25 offset (p_page-1)*25
  ), cards as (
   select p.*,photo.foto_url front_photo_url,stages.approved_count,stages.pending_approval,
    (select count(*) from public.rm_logs_aprovacao l where l.projeto_id=p.project_id and l.celula_id=cell.id) approval_log_count
   from page p
   cross join lateral (
    select count(*) filter(where s.status='aprovado') approved_count,
     coalesce(bool_or(s.status is null or s.status='nulo'),false) pending_approval
    from public.rm_aprovacoes_etapas s where s.projeto_id=p.project_id and s.celula_origem_id=cell.id
     and (s.celula_projeto_id is null or s.celula_projeto_id=p.allocation_id) and s.ativo
     and rm_private.workshop_stage_owned_v1(s.id,office_id)
   ) stages
   left join lateral (
    select f.foto_url from public.rm_fotos f
    where f.projeto_id=p.project_id and not f.lixeira and f.foto_url like 'https://%' and char_length(f.foto_url)<=2048
     and (f.celula_id is null or rm_private.workshop_cell_owned_v1(f.celula_id,office_id))
     and (f.celula_projeto_id is null or exists(select 1 from public.rm_celulas_projeto a
      where a.id=f.celula_projeto_id and a.projeto_id=f.projeto_id and rm_private.workshop_cell_owned_v1(a.celula_id,office_id)
       and (f.celula_id is null or f.celula_id=a.celula_id)))
     and (f.tipo_recebimento='frente' or regexp_replace(translate(lower(coalesce(f.titulo,'')),
       'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),'[^a-z0-9]','','g')
       in ('frontal','vistafrontal','vistadianteira','inspecaovisualdomotorvistafrontal','inspecaovisualdomotorvistadianteira'))
    order by (f.tipo_recebimento='frente') desc nulls last,coalesce(f.numero,0),f.id limit 1
   ) photo on true
  )
  select jsonb_build_object('page',p_page,'total',(select count(*) from filtered),'items',coalesce(
   (select jsonb_agg((to_jsonb(card)-array['position','equipment_type'])||jsonb_build_object(
      'number',left(card.number,160),'name',left(card.name,500),'client',left(card.client,500),'equipment',left(card.equipment,1000))
     order by (card.status='retornado') desc,card.position,card.project_id)
    from cards card),'[]'::jsonb)) into payload;
  if p_project_id is not null and payload->'total'='0'::jsonb then return null;end if;
  return envelope||payload;
 end if;

 select p.* into project from public.rm_projetos p where p.id=p_project_id
  and rm_private.workshop_project_owned_v1(p.id,office_id) and p.data_real_de_entrega is null
  and p.status_pcp is distinct from 'cancelado' and p.status_pcp is distinct from 'finalizando_para_faturar';
 if not found then return null;end if;
 select a.* into allocation from public.rm_celulas_projeto a where a.celula_id=cell.id and a.projeto_id=project.id
  and a.visibilidade and not a.retirada;
 if not found then return null;end if;
 select e.* into equipment from public.rm_equipamentos e where e.id=project.equipamento_id and e.projeto_id=project.id;
 tables:=jsonb_build_object('rm_celulas',jsonb_build_array(to_jsonb(cell)),
  'rm_projetos',jsonb_build_array(to_jsonb(project)),'rm_celulas_projeto',jsonb_build_array(to_jsonb(allocation)),
  'rm_equipamentos',case when equipment.id is not null then jsonb_build_array(to_jsonb(equipment)) else '[]'::jsonb end,
  'rm_clientes',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.rm_clientes c
   where c.id=project.cliente_id and rm_private.workshop_read_visible_v1('client',c.id,office_id)),'[]'::jsonb),
  'rm_tipos_equipamento',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.rm_tipos_equipamento t
   where t.id in(project.tipo_equipamento_id,equipment.tipo_equipamento_id)
    and rm_private.workshop_read_visible_v1('equipment_type',t.id,office_id)),'[]'::jsonb));

 if p_mode in('project','offline') then
  tables:=tables||jsonb_build_object(
   'rm_aprovacoes_etapas',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.rm_aprovacoes_etapas s
    where s.projeto_id=project.id and s.celula_origem_id=cell.id and (s.celula_projeto_id is null or s.celula_projeto_id=allocation.id)
     and s.ativo and rm_private.workshop_stage_owned_v1(s.id,office_id)),'[]'::jsonb),
   'rm_logs_aprovacao',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.rm_logs_aprovacao l
    where l.projeto_id=project.id and l.celula_id=cell.id),'[]'::jsonb));
 end if;

 if p_mode in('forms','offline') then
  with models as materialized (
   select f.* from public.rm_forms f where f.id=any(allocation.forms_ids)
    and rm_private.workshop_read_visible_v1('form_model',f.id,office_id)
  ), records as materialized (
   select r.* from public.rm_registros_formulario r join models m on m.id=r.form_id
   where r.projeto_id=project.id and r.celula_id=cell.id
  )
  select tables||jsonb_build_object(
   'rm_forms',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from models m),'[]'::jsonb),
   'rm_questoes',coalesce((select jsonb_agg(to_jsonb(q) order by q.id) from public.rm_questoes q join models m on m.id=q.form_id),'[]'::jsonb),
   'rm_itens_questoes',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from rm_private.workshop_form_options_v1 i join models m on m.id=i.form_id),'[]'::jsonb),
   'rm_registros_formulario',coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from records r),'[]'::jsonb),
   'rm_respostas',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from public.rm_respostas a join records r on r.id=a.registro_formulario_id),'[]'::jsonb)) into tables;
  select coalesce(bool_or(q->>'tipo'='cliente'),false),coalesce(bool_or(q->>'tipo'='colaborador'),false)
   into needs_clients,needs_collaborators from jsonb_array_elements(tables->'rm_questoes') q;
  if needs_clients then
   tables:=jsonb_set(tables,'{rm_clientes}',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.rm_clientes c
    where rm_private.workshop_read_owned_v1('client',c.id,office_id)),'[]'::jsonb));
  end if;
 end if;

 if p_mode in('gallery','offline') then
  tables:=tables||jsonb_build_object('rm_fotos',coalesce((select jsonb_agg(to_jsonb(f)||jsonb_build_object('celula_nome',c.nome) order by f.id)
   from public.rm_fotos f left join public.rm_celulas c on c.id=f.celula_id and rm_private.workshop_cell_owned_v1(c.id,office_id)
   where f.projeto_id=project.id and not f.lixeira and (f.celula_id is null or c.id is not null)
    and (f.celula_id=cell.id or nullif(btrim(f.foto_url),'') is not null)
    and (f.celula_projeto_id is null or exists(select 1 from public.rm_celulas_projeto a
     where a.id=f.celula_projeto_id and a.projeto_id=f.projeto_id and rm_private.workshop_cell_owned_v1(a.celula_id,office_id)
      and (f.celula_id is null or f.celula_id=a.celula_id)))),'[]'::jsonb));
 end if;

 if p_mode in('comments','offline') then
  tables:=tables||jsonb_build_object('rm_comentarios',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.rm_comentarios c
   where c.projeto_id=project.id and c.celula_id=cell.id),'[]'::jsonb));
 end if;

 if p_mode in('documents','offline') then
  tables:=tables||jsonb_build_object(
   'rm_docs',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.rm_docs d where d.projeto_id=project.id),'[]'::jsonb),
   'rm_documentos',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.rm_documentos d where d.projeto_id=project.id),'[]'::jsonb));
 end if;

 -- Include only the names needed to interpret the returned records. Never send identity or credential fields.
 tables:=tables||jsonb_build_object('rm_users',coalesce((
  with referred(id) as (
   select unnest(array[operator_id,project.created_by_user_id,project.gestor_responsavel_id,allocation.responsavel_id,
    allocation.replanejada_por_id,allocation.modified_by_id])
   union select (r->>'aprovador_id')::uuid from jsonb_array_elements(tables->'rm_logs_aprovacao') r
   union select (r->>'cadastrado_por_id')::uuid from jsonb_array_elements(tables->'rm_comentarios') r
   union select unnest(array[(r->>'created_by_user_id')::uuid,(r->>'modified_by_id')::uuid]) from jsonb_array_elements(tables->'rm_fotos') r
   union select unnest(array[(r->>'aprovador_id')::uuid,(r->>'aprovado_por_id')::uuid]) from jsonb_array_elements(tables->'rm_aprovacoes_etapas') r
   union select unnest(array[(r->>'created_by_user_id')::uuid,(r->>'identidade_user_id')::uuid,(r->>'responsavel_user_id')::uuid,
    (r->>'avaliador_user_id')::uuid,(r->>'user_revisao_id')::uuid]) from jsonb_array_elements(tables->'rm_registros_formulario') r
  )
  select jsonb_agg(jsonb_build_object('id',u.id,'nome',u.nome,'cargo',u.cargo,'perfil',u.perfil,'status',u.status,'updated_at',u.updated_at) order by u.id)
   from public.rm_users u where (needs_collaborators or u.id in(select id from referred))
    and rm_private.workshop_mobile_actor_visible_v1(u.id,operator_id,office_id)
 ),'[]'::jsonb));

 envelope:=envelope||jsonb_build_object('project_id',project.id);
 version:=encode(sha256(convert_to((envelope||jsonb_build_object('tables',tables))::text,'UTF8')),'hex');
 if p_revision=version then
  return envelope||jsonb_build_object('revision',version,'unchanged',true,'tables','{}'::jsonb);
 end if;
 payload:=envelope||jsonb_build_object('revision',version,'unchanged',false,'tables',tables);
 if octet_length(payload::text)>8388608 then raise exception 'O projeto excedeu o limite de dados desta consulta.' using errcode='PT413';end if;
 return payload;
end
$$;

revoke all on function public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
