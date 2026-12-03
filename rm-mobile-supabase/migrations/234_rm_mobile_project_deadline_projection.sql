begin;
set local lock_timeout='5s';
do $migration$
declare
 source text:=pg_get_functiondef('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)'::regprocedure);
 anchor constant text := 'a.status,a.data_limite deadline,p.updated_at,a.updated_at allocation_updated_at,';
begin
 if strpos(source,anchor)=0 then raise exception 'A projeção mobile de projetos mudou.'; end if;
 execute replace(source,anchor,anchor||$s$
    p.data_prevista_final,p.data_real_de_entrega,p.status_pcp,$s$);
end
$migration$;
commit;
