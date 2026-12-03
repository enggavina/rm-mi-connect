begin;
set local lock_timeout='5s';

-- Receiving keeps its original text. The current linked equipment supplies
-- the description for operational reads and for newly generated reports.
do $migration$
declare
 target regprocedure;
 source text;
 item record;
begin
 for item in select * from (values
  ('rm_private.workshop_project_read_data_v1(text,jsonb,uuid)',
   $s$coalesce(nullif(p.descricao_equipamento,''),nullif(e.descricao,''))$s$,
   $s$coalesce(nullif(btrim(e.descricao),''),nullif(p.descricao_equipamento,''))$s$),
  ('rm_private.workshop_project_read_data_v1(text,jsonb,uuid)',
   $s$or strpos(lower(coalesce(p.descricao_equipamento,'')),term)>0$s$,
   $s$or strpos(lower(coalesce(
    (select nullif(btrim(current_equipment.descricao),'') from public.rm_equipamentos current_equipment
      where current_equipment.id=p.equipamento_id and current_equipment.projeto_id=p.id),
      p.descricao_equipamento,'')),term)>0$s$),
  ('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
   $s$coalesce(nullif(p.descricao_equipamento,''),nullif(e.descricao,'')) equipment$s$,
   $s$coalesce(nullif(btrim(e.descricao),''),nullif(p.descricao_equipamento,'')) equipment$s$),
  ('rm_private.online_operation_projection_v1(uuid,uuid,uuid,uuid,integer,uuid[])',
   $s$coalesce(nullif(p.descricao_equipamento,''),e.descricao)$s$,
   $s$coalesce(nullif(btrim(e.descricao),''),p.descricao_equipamento)$s$),
  ('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)',
   'coalesce(p.descricao_equipamento,e.descricao,t.nome)',
   $s$coalesce(nullif(btrim(e.descricao),''),nullif(p.descricao_equipamento,''),t.nome)$s$),
  ('public.rm_sso_project_dossier_sources_v1(text,jsonb,uuid,boolean,boolean,jsonb)',
   'coalesce(p.descricao_equipamento,e.descricao,t.nome)',
   $s$coalesce(nullif(btrim(e.descricao),''),nullif(p.descricao_equipamento,''),t.nome)$s$)
 ) patches(signature,old_value,new_value)
 loop
   target:=item.signature::regprocedure;
   source:=pg_get_functiondef(target);
   if strpos(source,item.old_value)=0 then raise exception 'Contrato de descrição alterado em %',target; end if;
   execute replace(source,item.old_value,item.new_value);
 end loop;
end
$migration$;
commit;
