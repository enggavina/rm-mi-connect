begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $equipment_fields$
declare
  sources text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  field_position text:='''numero_serie'',e.numero_serie,''tensao_v'',e.tensao_estator';
  new_fields text:='''fabricante'',e.fabricante,''modelo'',e.modelo,''rotacao'',e.rotacao,''grau_ip'',e.grau_ip,';
begin
  if strpos(sources,field_position)=0 or strpos(sources,new_fields)<>0
    or strpos(sources,'left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id')=0 then
    raise exception 'Definição inesperada da fonte de equipamento do relatório';
  end if;
  execute replace(sources,field_position,new_fields||field_position);
end;
$equipment_fields$;

notify pgrst,'reload schema';
commit;
