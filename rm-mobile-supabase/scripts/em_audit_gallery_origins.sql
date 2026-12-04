begin read only;
set local statement_timeout='60s';
with photo_origins as materialized (
 select f.id,f.projeto_id,
   case when f.celula_projeto_id is not null and a.id is null then 'vinculo_indisponivel'
        when f.celula_id is not null and a.celula_id is not null and f.celula_id<>a.celula_id then 'origem_conflitante'
        when coalesce(f.celula_id,a.celula_id) is null then 'sem_celula' end as issue,
   coalesce(f.celula_id,a.celula_id) as origin_id
 from public.rm_fotos f left join public.rm_celulas_projeto a on a.id=f.celula_projeto_id and a.projeto_id=f.projeto_id
 where f.projeto_id is not null and not f.lixeira and nullif(f.foto_url,'') is not null
), issues as (
 select projeto_id,issue,count(*) as total from photo_origins where issue is not null group by projeto_id,issue
), ambiguous as (
 select projeto_id,indice,count(*) as total from public.rm_celulas_projeto where not retirada and indice>0
 group by projeto_id,indice having count(*)>1
)
select jsonb_build_object(
 'fotos_analisadas',(select count(*) from photo_origins),
 'projetos_analisados',(select count(distinct projeto_id) from photo_origins),
 'diagnostico_de_origem',coalesce((select jsonb_agg(to_jsonb(issues) order by issue,projeto_id) from issues),'[]'::jsonb),
 'posicoes_repetidas',coalesce((select jsonb_agg(to_jsonb(ambiguous) order by projeto_id,indice) from ambiguous),'[]'::jsonb)
) as auditoria_galeria;
rollback;
