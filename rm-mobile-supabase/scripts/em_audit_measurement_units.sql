begin read only;
set local statement_timeout='60s';
with catalog as materialized (
 select option_key,bubble_display from public.rm_option_sets where option_set_key='dimensoes'
), found_records as materialized (
 select r.id from public.rm_registros_formulario r where r.preenchido or r.status::text in ('aprovado','concluido','direcionado')
  or exists(select 1 from public.rm_respostas a where a.registro_formulario_id=r.id)
), usage as (
 select 'questoes' kind, dimensoes::text code,count(*) total from public.rm_questoes group by 2
 union all
 select 'respostas', dimensoes::text,count(*) from public.rm_respostas a join found_records r on r.id=a.registro_formulario_id group by 2
 union all
 select 'rascunhos',question->>'dimensoes',count(*) from public.rm_form_template_drafts,
  lateral jsonb_array_elements(case when jsonb_typeof(content->'questions')='array' then content->'questions' else '[]'::jsonb end) question group by 2
)
select jsonb_build_object(
 'formularios_respondidos',(select count(*) from found_records),
 'catalogo',(select jsonb_agg(to_jsonb(catalog) order by option_key) from catalog),
 'usos',(select jsonb_agg(to_jsonb(usage)||jsonb_build_object('simbolo',catalog.bubble_display)
        order by kind,code) from usage left join catalog on catalog.option_key=usage.code)
) as auditoria_unidades;
rollback;
