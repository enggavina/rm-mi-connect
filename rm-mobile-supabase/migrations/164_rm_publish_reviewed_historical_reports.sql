begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $historical_publication$
declare
  publication text:=pg_get_functiondef('rm_private.report_publish_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)'::regprocedure);
  route_join text:=$joins$  join public.rm_celula_tipos_equipamento ce on ce.celula_id=r.celula_id and ce.tipo_equipamento_id=p_equipment
  join public.rm_celula_form_tipos_equipamento cf on cf.celula_tipo_equipamento_id=ce.id and cf.form_id=r.form_id
$joins$;
  approval_filter text:=$filter$    and jsonb_array_length(rm_private.report_form_answers_v1(r.id,r.celula_id,r.form_id,content))>0
  for share of r,p,ce,cf;$filter$;
  scoped_filter text:=$filter$    and jsonb_array_length(rm_private.report_form_answers_v1(r.id,r.celula_id,r.form_id,content))>0
    and (
      exists(select 1 from public.rm_celula_tipos_equipamento ce
        join public.rm_celula_form_tipos_equipamento cf on cf.celula_tipo_equipamento_id=ce.id and cf.form_id=r.form_id
        where ce.celula_id=r.celula_id and ce.tipo_equipamento_id=p_equipment for share of ce,cf)
      or (staged.template_id=target and staged.checked_project_id=p_project and staged.checked_record_id=r.id
        and staged.source_sha256=p_review_hash and staged.preview_sha256=p_preview_hash)
    )
  for share of r,p;$filter$;
begin
  -- Historical publication requires the approved occurrence and preview from the immutable technical review.
  if strpos(publication,'staged rm_private.report_catalog_legacy_draft_reviews;')=0
    or strpos(publication,route_join)=0 or strpos(publication,approval_filter)=0 then
    raise exception 'Definição inesperada da publicação técnica de relatório';
  end if;
  execute replace(replace(publication,route_join,''),approval_filter,scoped_filter);
end;
$historical_publication$;

notify pgrst,'reload schema';
commit;
