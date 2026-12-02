-- Included by web_report_templates.sql in its isolated report fixture transaction.
do $word_mcp$
declare
  session_hash text:=repeat('9',64);
  model_id uuid:=pg_temp.report_id(40);
  project_id uuid:=pg_temp.report_id(30);
  type_id uuid:=pg_temp.report_id(21);
  id_one uuid:=pg_temp.report_id(970);
  id_two uuid:=pg_temp.report_id(971);
  sha text:=repeat('b',64);
  data jsonb;
  spec jsonb:='{"file":"Local.docx","sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","fields":["os"],"mapping":{"os":{"field":"medicao"}}}';
  issued jsonb;
  result jsonb;
  source_version int;
  ids uuid[];
begin
  perform pg_temp.report_check(public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'project',
    '{"os":"LOCAL-01"}',false,false)=to_jsonb(project_id),'Word resolves a scoped exact OS');
  perform pg_temp.report_deny(format('select public.rm_sso_report_word_catalog_v1(%L,pg_temp.report_context(2),%L,%L,false,false)',
    session_hash,'project','{"os":"LOCAL-01"}'),'PT404');
  perform pg_temp.report_check(public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'occurrences',
    jsonb_build_object('project',project_id),false,true) @> jsonb_build_array(jsonb_build_object('id',pg_temp.report_id(32))),
    'approved occurrence is discoverable');
  perform pg_temp.report_deny(format('select public.rm_sso_report_word_catalog_v1(%L,pg_temp.report_context(1),%L,%L,false,false)',
    session_hash,'occurrences',jsonb_build_object('project',project_id)),'42501');
  select a.version into strict source_version from rm_private.report_template_assignments a where a.template_id=model_id and a.equipment_type_id=type_id;
  data:=jsonb_build_object('model',model_id,'source_version',source_version,'revision',0,'spec',spec);
  perform pg_temp.report_deny(format('select public.rm_sso_report_word_catalog_v1(%L,pg_temp.report_context(1),%L,%L,false,false)',
    session_hash,'save',data),'42501');
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'save',data,true,false);
  perform pg_temp.report_check(result->>'revision'='1','Word draft with immutable source revision');
  perform pg_temp.report_check(result=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'save',data,true,false),
    'retry draft');
  data:=jsonb_build_object('model',model_id,'revision',1,'spec',spec,'types',jsonb_build_array(type_id));
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'publish',data,true,false);
  perform pg_temp.report_check(result->>'version'='1','publish to assigned equipment type');
  perform pg_temp.report_check(result=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'publish',data,true,false),
    'retry publication');
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'list',jsonb_build_object('project',project_id),false,false);
  perform pg_temp.report_check(result @> jsonb_build_array(jsonb_build_object('template_id',model_id,'version',1)), 'applicable Word version');
  spec:=jsonb_set(spec,'{file}','"Nova.docx"');
  data:=data||jsonb_build_object('spec',spec,'source_version',source_version);
  perform public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'save',data,true,false);
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'publish',data||'{"revision":2}',true,false);
  perform pg_temp.report_check(result->>'version'='2','Word revision increments');
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'version',
    jsonb_build_object('project',project_id,'model',model_id,'version',1),false,false);
  perform pg_temp.report_check(result->'spec'->>'file'='Local.docx','previous Word bytes reference preserved');

  ids:=array[id_one,id_two];
  for i in 1..2 loop
    data:=jsonb_build_object('id',ids[i],'model',model_id,'word_version',i,'sha256',sha,'bytes',158,'digest',repeat('a',64),
      'sources',jsonb_build_object('medicao',jsonb_build_array(jsonb_build_object('kind','form','id',pg_temp.report_id(32)))));
    if i=2 then
      perform pg_temp.report_deny(format('select public.rm_sso_report_word_issue_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,false)',
        session_hash,project_id,data||'{"origin":"foreign-origin"}'),'22023');
      data:=data||'{"origin":"word-hosted"}';
    end if;
    perform pg_temp.report_check(public.rm_sso_report_word_issue_v1(session_hash,pg_temp.report_context(1),project_id,
      data,true,true,true,false) is null,'new request has no issuance');
    perform pg_temp.report_deny(format('select public.rm_sso_report_word_issue_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,true)',
      session_hash,project_id,data),'PT409');
    insert into storage.objects(bucket_id,name,metadata,user_metadata,version)
      values('rm-documentos',rm_private.project_report_job_path_v1(project_id,ids[i]),
        '{"mimetype":"application/pdf","size":158}',jsonb_build_object('sha256',sha),'word-fixture');
    issued:=public.rm_sso_report_word_issue_v1(session_hash,pg_temp.report_context(1),project_id,data,true,true,true,true);
    perform pg_temp.report_check(issued->>'origin'=coalesce(data->>'origin','word-local') and issued->>'word_version'=i::text
      and issued->>'document_id'=ids[i]::text,'Word origin, revision and document provenance');
    perform pg_temp.report_check(issued=public.rm_sso_report_word_issue_v1(session_hash,pg_temp.report_context(1),
      project_id,data,true,true,true,true),'retry the same PDF');
    perform pg_temp.report_deny(format('select public.rm_sso_report_word_issue_v1(%L,pg_temp.report_context(2),%L,%L,true,true,true,true)',
      session_hash,project_id,data),'PT404');
    if i=1 then
      perform public.rm_sso_project_report_accept_v1(session_hash,pg_temp.report_context(1),project_id,id_one,sha,true,true,true);
    end if;
  end loop;
  result:=public.rm_sso_project_report_jobs_v1(session_hash,pg_temp.report_context(1),project_id,'download',true,true,false,
    jsonb_build_object('jobId',id_one));
  perform pg_temp.report_check(result ? 'technical_acceptance' and result->>'sha256'=sha,'first PDF and acceptance survive reissue');
  result:=public.rm_sso_project_report_receipt_v1(session_hash,pg_temp.report_context(1),project_id,id_two,true,true);
  perform pg_temp.report_check(result->'references'->'medicao'->0->>'id'=pg_temp.report_id(32)::text,'exact occurrence in receipt');
  perform pg_temp.report_check(exists(select 1 from public.rm_documentos where id=id_two and projeto_id=project_id),
    'emitted Word PDF is a document of the OS');
  result:=public.rm_sso_project_dossier_sources_v1(session_hash,pg_temp.report_context(1),project_id,true,true);
  perform pg_temp.report_check(result->'sources' @> jsonb_build_array(jsonb_build_object('id',id_two,'source','report')),
    'emitted Word PDF is selectable in the dossier');
end
$word_mcp$;
