\set ON_ERROR_STOP on
-- This rehearsal uses the BMA seed at the beginning of mobile_project_cache.sql.
do $$
begin
 if current_database()<>'em_010_homologacao'
   or inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet) then
   raise exception 'O ensaio é restrito ao banco local de homologação.';
 end if;
end
$$;
begin;
create temporary table approved_demo_ids(id uuid primary key) on commit drop;
insert into approved_demo_ids select unnest(:'alvos'::uuid[]);
do $$ begin if (select count(*) from approved_demo_ids)<>10 then
 raise exception 'A lista de confirmação expirou ou foi alterada.';
end if; end $$;

\if :seed
insert into auth.users(id) values(pg_temp.mc_id(1010));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.mc_id(1011),pg_temp.mc_id(1010),'Administrador de homologação','administrador');
insert into public.rm_projetos(id,numero,nome) select id,'DEMO-VALIDADO','Projeto de demonstração em homologação' from approved_demo_ids;
insert into rm_private.workshop_project_ownership(id,workshop_id) select id,pg_temp.mc_id(1) from approved_demo_ids;
insert into public.rm_celulas_projeto(projeto_id,celula_id,visibilidade,forms_ids)
 select id,pg_temp.mc_id(101),true,array[pg_temp.mc_id(601)] from approved_demo_ids;
insert into public.rm_equipamentos(projeto_id,descricao) select id,'Equipamento da demonstração' from approved_demo_ids;
update public.rm_projetos p set equipamento_id=e.id from public.rm_equipamentos e
 where e.projeto_id=p.id and p.id in(select id from approved_demo_ids);
insert into public.rm_registros_formulario(projeto_id,celula_id,form_id)
 select id,pg_temp.mc_id(101),pg_temp.mc_id(601) from approved_demo_ids;
insert into public.rm_respostas(registro_formulario_id,questao_id,resposta)
 select id,pg_temp.mc_id(701),'Resposta de homologação' from public.rm_registros_formulario
 where projeto_id in(select id from approved_demo_ids);
insert into public.rm_fotos(projeto_id,celula_id,titulo) select id,pg_temp.mc_id(101),'Foto de homologação' from approved_demo_ids;
insert into public.rm_docs(projeto_id,nome) select id,'Documento de homologação' from approved_demo_ids;
\else
create temporary table scope_before on commit drop as
 select rel.schema_name,rel.table_name,rel.ids from approved_demo_ids d
 cross join lateral rm_private.project_delete_scope_v1(d.id) rel;
select schema_name,table_name,sum(cardinality(ids)) as registros_no_escopo
 from scope_before group by schema_name,table_name having sum(cardinality(ids))>0 order by 1,2;
create temporary table demo_reads on commit drop as
 select
 (rm_private.workshop_project_read_data_v1('project_list','{"q":"DEMO-VALIDADO","status":null,"client":null,"cell":null,"page":1,"planning":false}',
 pg_temp.mc_id(1))->>'total')::int as web_count,
 (public.rm_mobile_workshop_project_cache_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),'list_cover',
 pg_temp.mc_id(101),null,1,'DEMO-VALIDADO',null,null)->>'total')::int as mobile_count,
 (rm_private.workshop_overview_v1('{"projects":true,"forms":false,"planning":false,"documents":false}',pg_temp.mc_id(1))->'counts'->>'projects')::int as dashboard_count;
select * from demo_reads;
do $$ begin
 perform pg_temp.mc_check((select web_count=10 and mobile_count=10 from demo_reads),'ten approved projects in both application reads');
end $$;
\if :apply
update rm_private.sso_settings set require_sso=false;
select set_config('request.jwt.claim.sub',pg_temp.mc_id(1010)::text,true);
select set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1"}',true);
do $$
declare target uuid; context jsonb; request jsonb; receipt jsonb; submission uuid; scope_row record; remaining bigint;
begin
 for target in select id from approved_demo_ids order by id loop
   context:=rm_private.project_delete_context_v1(target);
   submission:=gen_random_uuid();
   request:=jsonb_build_object('id',target,'expected_updated_at',context->'project'->>'updated_at',
     'expected_context_version',context->>'context_version','confirm_delete',true,'justificativa','EM-010, exclusão ensaiada em homologação');
   set local role authenticated;
   receipt:=public.rm_web_mutate_v1(submission,'delete_project',request);
   perform pg_temp.mc_check(receipt#>>'{record,deleted}'='true','physical deletion receipt');
   perform pg_temp.mc_check((public.rm_web_mutate_v1(submission,'delete_project',request)->>'idempotent_replay')::boolean,'idempotent deletion receipt');
   reset role;
   begin
     insert into public.rm_projetos(id,nome) values(target,'Recriação indevida');
     raise exception 'Projeto recriado após exclusão.';
   exception when sqlstate 'PT410' then null;
   end;
 end loop;
 for scope_row in select * from scope_before where cardinality(ids)>0 loop
   execute format('select count(*) from %I.%I where %I=any($1)',scope_row.schema_name,scope_row.table_name,
     case when scope_row.table_name='project_route_instances' then 'projeto_id' else 'id' end) into remaining using scope_row.ids;
   perform pg_temp.mc_check(remaining=0,format('removed entries from %s.%s',scope_row.schema_name,scope_row.table_name));
 end loop;
 perform pg_temp.mc_check(exists(select 1 from public.rm_projetos where id=pg_temp.mc_id(301))
   and exists(select 1 from public.rm_forms where id=pg_temp.mc_id(601))
   and exists(select 1 from public.rm_celulas where id=pg_temp.mc_id(101))
   and exists(select 1 from public.rm_respostas where id=pg_temp.mc_id(731)),'unrelated project, shared resources and its answer preserved');
 perform pg_temp.mc_check((rm_private.workshop_project_read_data_v1('project_list','{"q":"DEMO-VALIDADO","status":null,"client":null,"cell":null,"page":1,"planning":false}',
   pg_temp.mc_id(1))->>'total')='0','no matching project in Web');
 perform pg_temp.mc_check((public.rm_mobile_workshop_project_cache_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),'list_cover',
   pg_temp.mc_id(101),null,1,'DEMO-VALIDADO',null,null)->>'total')='0','no matching project in the native view');
 perform pg_temp.mc_check((rm_private.workshop_overview_v1('{"projects":true,"forms":false,"planning":false,"documents":false}',pg_temp.mc_id(1))
   ->'counts'->>'projects')::int=(select dashboard_count-10 from demo_reads),'dashboard reflects removed projects');
end
$$;
select 'EM-010 · dez projetos removidos em homologação, compartilhados preservados, Web e Mobile atualizados' as resultado;
\endif
\endif
commit;
