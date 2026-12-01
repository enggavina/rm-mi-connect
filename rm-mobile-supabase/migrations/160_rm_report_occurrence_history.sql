begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $occurrence_history$
declare
  current_definition text:=pg_get_functiondef('public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)'::regprocedure);
  declarations constant text:='office uuid;actor uuid;deadline timestamptz;job rm_private.project_report_jobs;ident uuid;job_key uuid;';
  list_start constant text:='  if p_operation=''list'' then';
  visibility constant text:='       and (p_forms or not j.needs_forms) and (p_photos or not j.needs_photos)';
  retry_start constant text:='  if p_operation=''retry'' then';
begin
  if array_length(string_to_array(current_definition,declarations),1) is distinct from 2
    or array_length(string_to_array(current_definition,list_start),1) is distinct from 2
    or array_length(string_to_array(current_definition,visibility),1) is distinct from 2
    or array_length(string_to_array(current_definition,retry_start),1) is distinct from 2 then
    raise exception 'Definição inesperada do histórico de relatórios';
  end if;
  current_definition:=replace(current_definition,declarations,declarations||'occurrence uuid;');
  current_definition:=replace(current_definition,list_start,$scope$
  if p_operation in ('list','retry') and (p_data?'recordId') then
    occurrence:=(p_data->>'recordId')::uuid;
    if occurrence is null then raise exception 'Identificação do envio inválida.' using errcode='22023'; end if;
    if not p_forms then raise exception 'Sem permissão para consultar as fontes do formulário.' using errcode='42501'; end if;
    if not exists(select 1 from public.rm_registros_formulario r where r.id=occurrence and r.projeto_id=p_project
      and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)) then
      raise exception 'Envio indisponível nesta OS.' using errcode='PT404';
    end if;
  end if;
  if p_operation='list' then$scope$);
  current_definition:=replace(current_definition,visibility,visibility||$filter$
       and (occurrence is null or (j.category<>'dossie' and jsonb_path_exists(j.sources,
         '$.*[*] ? (@.kind == "form" && @.id == $record)',jsonb_build_object('record',occurrence))))$filter$);
  current_definition:=replace(current_definition,retry_start,retry_start||$retry$
    if occurrence is not null and (job.category='dossie' or not jsonb_path_exists(job.sources,
      '$.*[*] ? (@.kind == "form" && @.id == $record)',jsonb_build_object('record',occurrence))) then
      raise exception 'Emissão indisponível para este envio.' using errcode='PT404';
    end if;$retry$);
  execute current_definition;
end;
$occurrence_history$;

notify pgrst,'reload schema';
commit;
