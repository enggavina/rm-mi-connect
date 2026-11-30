begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_sso_project_dossier_sources_v1(
  p_session_hash text,p_context jsonb,p_project uuid,p_forms boolean,p_photos boolean,p_selection jsonb default null
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;deadline timestamptz;project_data jsonb;sources jsonb;selected jsonb;entry record;
  reference jsonb;kind_label text;label text;modified timestamptz;caption_text text;
  legacy_file text;needs_forms boolean;needs_photos boolean;
  native_prefix constant text:='https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/';
begin
  select a.workshop_id,a.valid_until into office,deadline from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  if p_project is null or p_forms is null or p_photos is null
    or (p_selection is not null and jsonb_typeof(p_selection) is distinct from 'array') then
    raise exception 'Seleção de dossiê inválida.' using errcode='22023';
  end if;
  select jsonb_build_object('id',p.id,'os',p.numero,'workshop',p_context->'workshop'->>'code',
    'client',coalesce(c.nome,p.cliente_nome_exportacao),'equipment',coalesce(p.descricao_equipamento,e.descricao,t.nome),
    'updated_at',p.updated_at) into project_data
    from public.rm_projetos p join rm_private.workshop_project_ownership own on own.id=p.id and own.workshop_id=office
    left join public.rm_clientes c on c.id=p.cliente_id and rm_private.workshop_read_visible_v1('client',c.id,office)
    left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
    left join public.rm_tipos_equipamento t on t.id=p.tipo_equipamento_id and rm_private.workshop_read_visible_v1('equipment_type',t.id,office)
    where p.id=p_project;
  if not found then raise exception 'OS indisponível nesta oficina.' using errcode='PT404'; end if;

  if p_selection is null then
    with candidates as (
      select j.id,'report'::text as source,j.title,case j.category when 'peritagem' then 'laudo' when 'ensaios' then 'ensaio'
        when 'fotos' then 'fotos' when 'comparativo' then 'comparativo' else 'anexo' end as kind,
        j.completed_at as updated_at,j.revision,j.template_version as model_version,j.completed_at created_at
      from rm_private.project_report_jobs j join public.rm_documentos d on d.id=j.id and d.projeto_id=p_project
      where j.project_id=p_project and j.workshop_id=office and j.status='succeeded'
        and (p_forms or not j.needs_forms) and (p_photos or not j.needs_photos)
      union all select d.id,'document',d.nome,case when lower(coalesce(d.tipo_documento,'')) like '%ensaio%' then 'ensaio' else 'anexo' end,
        d.updated_at,null,null,d.created_at from public.rm_documentos d
        where d.projeto_id=p_project and (p_forms or d.registro_formulario_id is null)
          and not exists(select 1 from rm_private.project_report_jobs j where j.id=d.id)
      union all select d.id,'attachment',d.nome,'anexo',d.updated_at,null,null,d.created_at
        from public.rm_docs d where d.projeto_id=p_project
      union all select f.id,'photo',coalesce(nullif(f.titulo,''),nullif(f.identificador_foto_key,''),'Foto do equipamento'),
        'fotos',f.updated_at,null,null,f.created_at
        from public.rm_fotos f where p_photos and f.projeto_id=p_project and not f.lixeira
          and (f.celula_id is null or rm_private.workshop_cell_owned_v1(f.celula_id,office))
          and (f.celula_projeto_id is null or exists(select 1 from public.rm_celulas_projeto a where a.id=f.celula_projeto_id and a.projeto_id=p_project
            and (f.celula_id is null or a.celula_id=f.celula_id) and rm_private.workshop_cell_owned_v1(a.celula_id,office)))
    )
    select coalesce(jsonb_agg(to_jsonb(candidates) order by case kind when 'laudo' then 1 when 'ensaio' then 2 when 'fotos' then 3
      when 'comparativo' then 4 else 5 end,created_at desc,id),'[]') into sources from candidates;
    if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
    return jsonb_build_object('project',project_data,'sources',sources);
  end if;
  if jsonb_array_length(p_selection) not between 1 and 60 or exists(select 1 from jsonb_array_elements(p_selection) j
    where jsonb_typeof(j.value) is distinct from 'object' or j.value-array['id','source','updated_at']<>'{}'
      or jsonb_typeof(j.value->'id') is distinct from 'string' or jsonb_typeof(j.value->'source') is distinct from 'string'
      or jsonb_typeof(j.value->'updated_at') is distinct from 'string') then
    raise exception 'Identifique cada fonte do dossiê.' using errcode='22023';
  end if;
  if (select count(distinct (j.value->>'source',j.value->>'id')) from jsonb_array_elements(p_selection) j)
    <>jsonb_array_length(p_selection) then raise exception 'A mesma fonte apareceu duas vezes no dossiê.' using errcode='22023'; end if;
  selected:='[]';
  for entry in select * from jsonb_to_recordset(p_selection) as e(id uuid,source text,updated_at timestamptz) loop
    reference:=null;legacy_file:=null;label:=null;modified:=null;caption_text:=null;needs_forms:=false;needs_photos:=false;
    case entry.source
      when 'report' then
        select j.title,j.completed_at,case j.category when 'peritagem' then 'laudo' when 'ensaios' then 'ensaio'
          when 'fotos' then 'fotos' when 'comparativo' then 'comparativo' else 'anexo' end,
          jsonb_build_object('object_path',rm_private.project_report_job_path_v1(p_project,j.id),
            'sha256',j.output_sha256,'byte_size',j.output_bytes,'mime','application/pdf','revision',j.revision,'model_version',j.template_version,
            'needs_forms',j.needs_forms,'needs_photos',j.needs_photos),j.needs_forms,j.needs_photos
        into label,modified,kind_label,reference,needs_forms,needs_photos
        from rm_private.project_report_jobs j join public.rm_documentos d on d.id=j.id and d.projeto_id=p_project
        where j.id=entry.id and j.project_id=p_project and j.workshop_id=office and j.status='succeeded'
          and (p_forms or not j.needs_forms) and (p_photos or not j.needs_photos);
      when 'photo' then
        if not p_photos then raise exception 'Fotos indisponíveis neste perfil.' using errcode='42501'; end if;
        select coalesce(nullif(f.titulo,''),nullif(f.identificador_foto_key,''),'Foto do equipamento'),f.updated_at,coalesce(f.legenda,f.descricao)
          into label,modified,caption_text from public.rm_fotos f where f.id=entry.id and f.projeto_id=p_project and not f.lixeira;
        kind_label:='fotos';
        needs_photos:=true;
        if modified is not null and modified=entry.updated_at then
          reference:=public.rm_sso_project_report_photo_refs_v1(p_session_hash,p_context,p_project,
            jsonb_build_array(jsonb_build_object('id',entry.id,'updated_at',entry.updated_at)))->0;
        end if;
      when 'document' then
        select d.nome,d.updated_at,case when lower(coalesce(d.tipo_documento,'')) like '%ensaio%' then 'ensaio' else 'anexo' end,
          d.registro_formulario_id is not null
          into label,modified,kind_label,needs_forms from public.rm_documentos d where d.id=entry.id and d.projeto_id=p_project
            and (p_forms or d.registro_formulario_id is null)
            and not exists(select 1 from rm_private.project_report_jobs j where j.id=d.id);
        if modified is not null then
          reference:=rm_private.workshop_project_link_v1('document_link',jsonb_build_object('id',entry.id,'source','documentos'),office);
        end if;
      when 'attachment' then
        select d.nome,d.updated_at into label,modified from public.rm_docs d where d.id=entry.id and d.projeto_id=p_project;
        kind_label:='anexo';
        if modified is not null then
          reference:=rm_private.workshop_project_link_v1('document_link',jsonb_build_object('id',entry.id,'source','docs'),office);
        end if;
      else raise exception 'Origem de dossiê inválida.' using errcode='22023';
    end case;
    if modified is null then raise exception 'Uma fonte não pertence a esta OS ou não está disponível ao perfil.' using errcode='PT404'; end if;
    if modified is distinct from entry.updated_at then
      raise exception 'Uma fonte mudou. Revise a seleção do dossiê.' using errcode='PT409';
    end if;
    if entry.source in('document','attachment') then
      legacy_file:=reference->>'file';
      if starts_with(legacy_file,native_prefix||'mobile-oficina/') and not exists(select 1 from rm_private.mobile_workshop_uploads u
        where u.project_id=p_project and u.workshop_id=office and u.kind='document' and u.stored_at is not null
          and u.object_path=substr(legacy_file,length(native_prefix)+1)) then
        reference:=null;
      end if;
      if legacy_file is not null and (exists(select 1 from public.rm_documentos d where d.projeto_id<>p_project and d.arquivo_url=legacy_file)
        or exists(select 1 from public.rm_docs d where d.projeto_id<>p_project and d.arquivo_url=legacy_file)
        or exists(select 1 from rm_private.project_attachment_uploads u where reference->>'web_dossier_path'=u.object_path and u.projeto_id<>p_project)) then
        reference:=null;
      end if;
    end if;
    selected:=selected||jsonb_build_array(jsonb_build_object('id',entry.id,'source',entry.source,'kind',kind_label,'title',label,
      'updated_at',modified,'caption',caption_text,'needs_forms',needs_forms,'needs_photos',needs_photos,'reference',reference));
  end loop;
  if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  return jsonb_build_object('project',project_data,'sources',selected);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Identificação da fonte inválida.' using errcode='22023';
end;
$$;
revoke all on function public.rm_sso_project_dossier_sources_v1(text,jsonb,uuid,boolean,boolean,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_dossier_sources_v1(text,jsonb,uuid,boolean,boolean,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
