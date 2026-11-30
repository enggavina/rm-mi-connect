begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function rm_private.report_web_actor_v1(p_session_hash text,p_context jsonb)
returns table(workshop_id uuid,actor_id uuid,valid_until timestamptz)
language plpgsql set search_path='' as $$
declare
  authority_issuer constant text:='https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1';
  principal jsonb;subject_id uuid;session_expiry timestamptz;ctx_expiry timestamptz;ctx_issued timestamptz;
begin
  select b.subject,u.id,s.expires_at into subject_id,actor_id,session_expiry
  from rm_private.sso_sessions s join rm_private.sso_identity_bindings b on b.id=s.binding_id
  join public.rm_users u on u.id=b.rm_user_id and u.auth_user_id=b.auth_user_id
  join auth.sessions a on a.id=s.local_session_id and a.user_id=b.auth_user_id
  where s.hash=p_session_hash and b.enabled and b.issuer=authority_issuer and u.status='ativo'
    and u.perfil in('administrador','padr_o','auditor') for share of s,b,u,a;
  principal:=p_context->'principals'->0;
  if actor_id is null or session_expiry<=clock_timestamp()
    or p_context->'version' is distinct from '2'::jsonb or p_context->>'application' is distinct from 'em'
    or p_context->>'channel' is distinct from 'web' or p_context->>'authority' is distinct from authority_issuer
    or p_context->'workshop'->'active' is distinct from 'true'::jsonb
    or jsonb_typeof(p_context->'principals') is distinct from 'array' or jsonb_array_length(p_context->'principals')<>1
    or principal->>'kind' is distinct from 'corporate' or principal->>'issuer' is distinct from authority_issuer
    or principal->>'subject' is distinct from subject_id::text then
    raise exception 'Contexto de oficina inválido.' using errcode='42501';
  end if;
  ctx_issued:=(p_context->>'issued_at')::timestamptz;
  ctx_expiry:=(p_context->>'expires_at')::timestamptz;
  select w.id into workshop_id from rm_private.workshop_references w
    where w.id=(p_context->'workshop'->>'id')::uuid and w.code=p_context->'workshop'->>'code' and w.authority=authority_issuer for share;
  if workshop_id is null or ctx_issued is null or ctx_expiry is null or not isfinite(ctx_issued) or not isfinite(ctx_expiry)
    or abs(extract(epoch from clock_timestamp()-ctx_issued))>15 or ctx_expiry<=clock_timestamp()
    or ctx_expiry<=ctx_issued or ctx_expiry-ctx_issued>interval '5 minutes' then
    raise exception 'Oficina indisponível ou contexto expirado.' using errcode='42501';
  end if;
  valid_until:=least(session_expiry,ctx_expiry);
  return next;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Contexto de oficina inválido.' using errcode='42501';
end;
$$;
revoke all on function rm_private.report_web_actor_v1(text,jsonb) from public,anon,authenticated,service_role;

create function public.rm_sso_project_report_sources_v1(
  p_session_hash text,p_context jsonb,p_project uuid,p_template uuid default null,p_forms boolean default false,p_photos boolean default false
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;valid_until timestamptz;equipment_type uuid;project_data jsonb;models jsonb;chosen jsonb;blueprint jsonb;
  requested_forms boolean;requested_photos boolean;records jsonb;photos jsonb;
begin
  select a.workshop_id,a.valid_until into office,valid_until from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  if p_project is null or p_forms is null or p_photos is null then raise exception 'Consulta de relatório inválida.' using errcode='22023'; end if;
  select p.tipo_equipamento_id, jsonb_build_object('id',p.id,'updated_at',p.updated_at,'numero',p.numero,
      'fields',jsonb_build_object('ordem_servico',p.numero,'cliente',coalesce(c.nome,p.cliente_nome_exportacao),
        'equipamento',coalesce(p.descricao_equipamento,e.descricao,t.nome),
        'fabricante_modelo',nullif(concat_ws(' / ',nullif(e.fabricante,''),nullif(e.modelo,'')),''),
        'numero_serie',e.numero_serie,'tensao_v',e.tensao_estator,'potencia_kw',e.potencia,'escopo',p.escopo_abreviado),
      'equipmentUpdatedAt',e.updated_at,'clientUpdatedAt',c.updated_at) into equipment_type,project_data
    from public.rm_projetos p
    join rm_private.workshop_project_ownership owned on owned.id=p.id and owned.workshop_id=office
    left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id
    left join public.rm_clientes c on c.id=p.cliente_id and rm_private.workshop_read_visible_v1('client',c.id,office)
    left join public.rm_tipos_equipamento t on t.id=p.tipo_equipamento_id and rm_private.workshop_read_visible_v1('equipment_type',t.id,office)
    where p.id=p_project;
  if not found then raise exception 'OS indisponível nesta oficina.' using errcode='PT404'; end if;
  if valid_until<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  if p_template is null then
    select coalesce(jsonb_agg(jsonb_build_object('id',v.template_id,'title',v.title,'category',v.category,'version',v.version)
      order by v.title,v.template_id),'[]') into models
    from rm_private.report_template_assignments a join rm_private.report_template_versions v
      on v.workshop_id=a.workshop_id and v.template_id=a.template_id and v.version=a.version
    where a.workshop_id=office and a.equipment_type_id=equipment_type;
    return jsonb_build_object('project',project_data,'models',models);
  end if;
  select v.definition,jsonb_build_object('id',v.template_id,'title',v.title,'version',v.version,'category',v.category) into blueprint,chosen
    from rm_private.report_template_assignments a join rm_private.report_template_versions v
      on v.workshop_id=a.workshop_id and v.template_id=a.template_id and v.version=a.version
    where a.workshop_id=office and a.equipment_type_id=equipment_type and a.template_id=p_template;
  if not found then raise exception 'Modelo indisponível para esta OS.' using errcode='PT404'; end if;
  select coalesce(bool_or(b->>'kind' in('answer','measurements')),false),
    coalesce(bool_or(b->>'kind' in('photo','gallery','comparison')),false) into requested_forms,requested_photos
    from jsonb_array_elements(blueprint->'bindings') as bindings(b);
  if (requested_forms and not p_forms) or (requested_photos and not p_photos) then
    raise exception 'Sem permissão para consultar as fontes do relatório.' using errcode='42501';
  end if;
  if requested_forms then
    with bindings as (
      select distinct (b->>'cellId')::uuid cell_id,(b->>'formId')::uuid form_id
      from jsonb_array_elements(blueprint->'bindings') as j(b) where b->>'kind' in('answer','measurements')
    ), candidates as (
      select b.*, sent.record as latest, approved.record as approved from bindings b
      left join lateral (
        select jsonb_build_object('id',r.id,'status',r.status,'updated_at',r.updated_at) record
        from public.rm_registros_formulario r where r.projeto_id=p_project and r.celula_id=b.cell_id and r.form_id=b.form_id
          and r.preenchido and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
        order by r.data_conclusao desc nulls last,r.created_at desc,r.id desc limit 1
      ) sent on true
      left join lateral (
        select jsonb_build_object('id',r.id,'status',r.status,'updated_at',r.updated_at,'reviewed_at',r.data_revisao) record
        from public.rm_registros_formulario r where r.projeto_id=p_project and r.celula_id=b.cell_id and r.form_id=b.form_id
          and r.preenchido and r.status='aprovado' and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
        order by r.data_revisao desc nulls last,r.data_conclusao desc nulls last,r.id desc limit 1
      ) approved on true
    )
    select coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('cell_name',c.nome,'form_name',f.titulo,'questions',coalesce((
      select jsonb_agg(jsonb_build_object('id',q.id,'label',q.enunciado) order by q.id) from public.rm_questoes q
      where q.form_id=s.form_id and exists(select 1 from jsonb_array_elements(blueprint->'bindings') as specific(b)
        where b->>'kind'='answer' and b->>'questionId'=q.id::text)
    ),'[]'),'answers',coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'question_id',a.questao_id,'label',coalesce(a.enunciado,q.enunciado),
        'type',coalesce(a.tipo,q.tipo),'answer',a.resposta,'items',case when cardinality(a.itens)>0 then a.itens else array(
          select coalesce(i.descricao,'Item histórico sem descrição') from unnest(a.itens_questoes_ids) with ordinality ids(id,position)
          left join public.rm_itens_questoes i on i.id=ids.id and i.questao_id=q.id order by ids.position) end,
        'date',a.date_inicio,'end_date',a.data_fim,'time',a.hora,
        'unit',coalesce(a.dimensoes,q.dimensoes),'updated_at',a.updated_at) order by a.indice,a.id)
      from public.rm_respostas a left join public.rm_questoes q on q.id=a.questao_id and q.form_id=s.form_id
      where a.registro_formulario_id=(s.approved->>'id')::uuid and q.id is not null
    ),'[]')) order by s.cell_id,s.form_id),'[]') into records from candidates s
    join public.rm_celulas c on c.id=s.cell_id and rm_private.workshop_cell_owned_v1(c.id,office)
    join public.rm_forms f on f.id=s.form_id and rm_private.workshop_read_visible_v1('form_model',f.id,office);
  end if;
  if requested_photos then
    with gallery as (
      select f.id,f.projeto_id,coalesce(f.celula_id,a.celula_id) as celula_id,f.titulo,f.legenda,f.descricao,f.etapa,f.tipo_recebimento,
        f.identificador_foto_key,f.numero,f.selecao_relatorio,f.updated_at,c.nome as cell_name,
        case when nullif(f.foto_url,'') is not null then
          ((count(*) filter(where nullif(f.foto_url,'') is not null) over(order by f.numero,f.id)-1)/24+1)::int
        end as gallery_page,
        f.celula_id is null or a.id is null or f.celula_id=a.celula_id as consistent_cell
      from public.rm_fotos f left join public.rm_celulas_projeto a on a.id=f.celula_projeto_id and a.projeto_id=f.projeto_id
      left join public.rm_celulas c on c.id=coalesce(f.celula_id,a.celula_id)
      where f.projeto_id=p_project and not f.lixeira
        and (f.celula_id is null or rm_private.workshop_cell_owned_v1(f.celula_id,office))
        and (f.celula_projeto_id is null or rm_private.workshop_cell_owned_v1(a.celula_id,office))
    )
    select coalesce(jsonb_agg(to_jsonb(rows)-'consistent_cell' order by rows.numero,rows.id),'[]') into photos
    from (select * from gallery where consistent_cell order by numero,id limit 501) rows;
    if jsonb_array_length(photos)>500 then raise exception 'A galeria excede o limite de conferência.' using errcode='PT413'; end if;
  end if;
  return jsonb_build_object('project',project_data,'model',chosen,'blueprint',blueprint,
    'records',coalesce(records,'[]'),'photos',coalesce(photos,'[]'));
end;
$$;
revoke all on function public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean) to service_role;

create function public.rm_sso_project_report_photo_refs_v1(p_session_hash text,p_context jsonb,p_project uuid,p_photos jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  native_prefix constant text:='https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/';
  office uuid;deadline timestamptz;requested record;photo_id uuid;reference jsonb;original text;results jsonb:='[]';
begin
  select a.workshop_id,a.valid_until into office,deadline from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  if p_project is null or jsonb_typeof(p_photos) is distinct from 'array' or jsonb_array_length(p_photos)>100 then
    raise exception 'Seleção de fotos inválida.' using errcode='22023';
  end if;
  if not rm_private.workshop_project_owned_v1(p_project,office) then
    raise exception 'OS indisponível nesta oficina.' using errcode='PT404';
  end if;
  for requested in select * from jsonb_to_recordset(p_photos) as r(id uuid,updated_at timestamptz) loop
    select f.id into photo_id from public.rm_fotos f
      where f.id=requested.id and f.projeto_id=p_project and not f.lixeira and f.updated_at=requested.updated_at
      for share of f;
    if photo_id is null then
      raise exception 'Uma foto da OS mudou durante a conferência.' using errcode='PT409';
    end if;
    reference:=rm_private.workshop_media_reference_v1(jsonb_build_object('id',photo_id,'source','project_photo'),office);
    if reference is null then raise exception 'Foto indisponível nesta OS.' using errcode='PT404'; end if;
    original:=reference->>'file';
    if starts_with(original,native_prefix||'mobile-oficina/') then
      if not exists(select 1 from rm_private.mobile_workshop_uploads u
        where u.workshop_id=office and u.project_id=p_project and u.kind='photo' and u.stored_at is not null
          and u.object_path=substr(original,length(native_prefix)+1)) then
        reference:=jsonb_build_object('id',photo_id,'file',null);
      end if;
    elsif exists(select 1 from public.rm_fotos other
      where other.projeto_id is not null and other.projeto_id<>p_project and other.foto_url=original and not other.lixeira) then
      -- Imported media shared between two OSs has no unambiguous origin for a technical report.
      reference:=jsonb_build_object('id',photo_id,'file',null);
    end if;
    results:=results||jsonb_build_array(reference);
  end loop;
  if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  return results;
end;
$$;
revoke all on function public.rm_sso_project_report_photo_refs_v1(text,jsonb,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_photo_refs_v1(text,jsonb,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
