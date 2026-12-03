begin;
set local lock_timeout = '5s';

do $migration$
declare
  reader text := pg_get_functiondef('rm_private.workshop_project_read_data_v1(text,jsonb,uuid)'::regprocedure);
  overview text := pg_get_functiondef('rm_private.workshop_overview_v1(jsonb,uuid)'::regprocedure);
  twin text := pg_get_functiondef('public.rm_web_workshop_snapshot_v1()'::regprocedure);
  list_columns constant text := 'p.descricao_equipamento,p.status_pcp,p.data_prevista_final,p.updated_at';
  list_result constant text := $s$'status_pcp',p.status_pcp,'data_prevista_final',p.data_prevista_final,'updated_at',p.updated_at$s$;
  overview_columns constant text := 'p.status_pcp,p.data_real_de_entrega,p.updated_at';
  overview_counts constant text := $s$'awaitingReview',case when forms$s$;
  twin_status constant text := $s$'investiga__o_de_garantia','executando_com_garantia')$s$;
begin
  if strpos(reader,list_columns)=0 or strpos(reader,list_result)=0 or
     strpos(overview,overview_columns)=0 or strpos(overview,overview_counts)=0 or strpos(twin,twin_status)=0 then
    raise exception 'As assinaturas de leitura do prazo de projetos mudaram.';
  end if;
  execute replace(replace(reader,list_columns,list_columns||',p.data_real_de_entrega'),
    list_result,list_result||$s$,'data_real_de_entrega',p.data_real_de_entrega$s$);
  execute replace(replace(overview,overview_columns,overview_columns||',p.data_prevista_final'),
    overview_counts,$s$'overdueProjects',case when projects then (select count(*) from own_projects
      where data_real_de_entrega is null
        and (status_pcp is null or status_pcp not in ('cancelado','finalizando_para_faturar'))
        and data_prevista_final < ((statement_timestamp() at time zone 'America/Sao_Paulo')::date::timestamp at time zone 'America/Sao_Paulo')) end,
    $s$||overview_counts);
  execute replace(twin,twin_status,$s$'investiga__o_de_garantia','executando_com_garantia','atrasado')$s$);
end
$migration$;
commit;
