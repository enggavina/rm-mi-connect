\set ON_ERROR_STOP on
begin;
set local time zone 'Pacific/Auckland';

create function pg_temp.test_id(n int) returns uuid language sql immutable as $$
 select ('23000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.check_view(ok boolean, msg text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAIL: %',msg; end if;
end $$;
create function pg_temp.ctx(office int, person int) returns jsonb language sql as $$
 select jsonb_build_object('version',2,'application','em','channel','web','authority','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
  'workshop',jsonb_build_object('id',pg_temp.test_id(office),'code',case office when 1 then 'BMA' else 'BRJ' end,
   'name','LOCAL workshop','active',true,'revision',1,'updated_at',stamp),
  'principals',jsonb_build_array(jsonb_build_object('kind','corporate','issuer','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
   'subject',pg_temp.test_id(14+person*10),'revision',1)), 'issued_at',stamp,'expires_at',stamp+interval '4 minutes')
 from (select clock_timestamp() stamp)s;
$$;
create function pg_temp.read(args jsonb, office int default 1, person int default 0, session_no int default 0)
returns jsonb language plpgsql as $$
declare result jsonb; request_id uuid:=gen_random_uuid(); sess_id int:=13+person*10+session_no*30;
begin
 perform set_config('request.jwt.claim.sub',pg_temp.test_id(11+person*10)::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.test_id(sess_id),'aal','aal1')::text,true);
 perform public.rm_sso_workshop_read_permit_v1(lpad(sess_id::text,64,'0'),request_id,'project_list',args,pg_temp.ctx(office,person));
 set local role authenticated;
 result:=public.rm_web_workshop_read_v1(request_id,'project_list',args);
 reset role;
 perform pg_temp.check_view(result->>'request_id'=request_id::text and result->>'workshop_id'=pg_temp.test_id(office)::text,'one-use authorized workshop');
 return result->'data';
exception when others then reset role;raise;
end $$;
create function pg_temp.config(rules jsonb default '[]', ordering jsonb default 'null', q text default '', how text default 'all')
returns jsonb language sql as $$
 select jsonb_build_object('q',q,'match',how,'conditions',rules,'sort',ordering);
$$;
create function pg_temp.rule(f text,op text,v text default '',e text default '') returns jsonb language sql as $$
 select jsonb_build_object('field',f,'op',op,'value',v,'end',e);
$$;
create function pg_temp.list_args(v jsonb default null,n int default 1,planning boolean default true,saved uuid default null)
returns jsonb language sql as $$
 select jsonb_build_object('advanced',true,'page',n,'planning',planning,'view',v,'saved',saved);
$$;
create function pg_temp.pref(cmd jsonb, person int default 0, office int default 1) returns jsonb language sql as $$
 select pg_temp.read(jsonb_build_object('planning',true,'preference',cmd),office,person);
$$;
create function pg_temp.throws(args jsonb,state text) returns void language plpgsql as $$
begin
 begin perform pg_temp.read(args); exception when others then if sqlstate=state then return;end if; raise;end;
 raise exception 'A consulta deveria ter sido recusada';
end $$;

select rm_private.workshop_adopt_bma_roots_v1(
 '[{"id":"23000000-0000-4000-8000-000000000001","code":"BMA"},{"id":"23000000-0000-4000-8000-000000000002","code":"BRJ"},{"id":"23000000-0000-4000-8000-000000000003","code":"BBH"}]',
 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
 (select count(*) from public.rm_projetos),(select count(*) from public.rm_celulas));
insert into auth.users(id) values(pg_temp.test_id(11)),(pg_temp.test_id(21));
insert into public.rm_users(id,auth_user_id,nome,perfil) values
 (pg_temp.test_id(12),pg_temp.test_id(11),'LOCAL Pessoa A','administrador'),
 (pg_temp.test_id(22),pg_temp.test_id(21),'LOCAL Pessoa B','padr_o');
insert into auth.sessions(id,user_id) values(pg_temp.test_id(13),pg_temp.test_id(11)),(pg_temp.test_id(23),pg_temp.test_id(21)),
 (pg_temp.test_id(43),pg_temp.test_id(11));
insert into rm_private.sso_identity_bindings(id,issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at)
select pg_temp.test_id(15+n),'https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
 pg_temp.test_id(14+n),pg_temp.test_id(12+n),pg_temp.test_id(11+n),true,pg_temp.test_id(12),clock_timestamp() from unnest(array[0,10]) n;
select public.rm_sso_session_put_v1(lpad(n::text,64,'0'),pg_temp.test_id(case when n=23 then 25 else 15 end),
 pg_temp.test_id(n),'local-project-views-'||n,clock_timestamp()+interval '30 minutes') from unnest(array[13,23,43]) n;

insert into public.rm_clientes(id,nome) values (pg_temp.test_id(50),'LOCAL Cliente A'),(pg_temp.test_id(51),'LOCAL Cliente BRJ');
insert into public.rm_tipos_equipamento(id,nome) values (pg_temp.test_id(60),'LOCAL Motor'),(pg_temp.test_id(61),'LOCAL Gerador BRJ');
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id) values
 ('client',pg_temp.test_id(50),pg_temp.test_id(1)),('client',pg_temp.test_id(51),pg_temp.test_id(2)),
 ('equipment_type',pg_temp.test_id(60),pg_temp.test_id(1)),('equipment_type',pg_temp.test_id(61),pg_temp.test_id(2));
insert into public.rm_celulas(id,nome) values(pg_temp.test_id(70),'Recebimento LOCAL'),(pg_temp.test_id(71),'Célula BRJ LOCAL');
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
 values(pg_temp.test_id(70),pg_temp.test_id(1)),(pg_temp.test_id(71),pg_temp.test_id(2));
insert into public.rm_projetos(id,numero,nome,descricao_equipamento,status_pcp,data_prevista_inicio,data_contratual,cliente_id,tipo_equipamento_id,gestor_responsavel_id)
select pg_temp.test_id(100+n),'OS '||n,'LOCAL Projeto','Motor LOCAL',
 case when n=2 then 'executando'::public.rm_status_pcp_enum else 'equipamento_inspecionado' end,
 '2026-12-01T15:00:00Z',case when n=2 then '2026-12-31T23:59:59-03'::timestamptz end,
 pg_temp.test_id(case when n=31 then 51 else 50 end),
 pg_temp.test_id(case when n=31 then 61 else 60 end),pg_temp.test_id(case when n=2 then 12 else 22 end)
from generate_series(1,31) n;
insert into rm_private.workshop_project_ownership(id,workshop_id)
 select pg_temp.test_id(100+n),pg_temp.test_id(case when n=31 then 2 else 1 end) from generate_series(1,31) n;
insert into public.rm_celulas_projeto(projeto_id,celula_id,retirada) values
 (pg_temp.test_id(102),pg_temp.test_id(70),false),(pg_temp.test_id(104),pg_temp.test_id(70),true),
 (pg_temp.test_id(131),pg_temp.test_id(71),false);

do $cases$
declare a jsonb; b jsonb; view jsonb; id1 uuid:=pg_temp.test_id(500); id2 uuid:=pg_temp.test_id(501);
begin
 view:=pg_temp.config(jsonb_build_array(pg_temp.rule('status','eq','executando'),
  pg_temp.rule('cell','eq',pg_temp.test_id(70)::text),pg_temp.rule('deadline','between','2026-12-01','2026-12-31'),
  pg_temp.rule('equipmentType','eq',pg_temp.test_id(60)::text),pg_temp.rule('responsible','eq','me')),'{"column":"number","direction":"asc"}','OS 2');
 a:=pg_temp.read(pg_temp.list_args(view));
 perform pg_temp.check_view(a->>'total'='1' and a->'rows'->0->>'id'=pg_temp.test_id(102)::text,'AND, pesquisa, responsável, tipo e data civil inclusiva');
 perform pg_temp.check_view(not (a->'choices')::text like '%BRJ%','facetas da oficina');
 perform pg_temp.throws(pg_temp.list_args(view,1,false),'42501');
 perform pg_temp.throws(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('number','gt','2')))),'22023');
 perform pg_temp.throws(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('created','between','2026-02-30','2026-12-31')))),'22023');
 perform pg_temp.throws(pg_temp.list_args(pg_temp.config('[]','{"column":"private_column","direction":"asc"}')),'22023');

 a:=pg_temp.read(pg_temp.list_args(pg_temp.config('[]','{"column":"number","direction":"asc"}','motor local')));
 b:=pg_temp.read(pg_temp.list_args(pg_temp.config('[]','{"column":"number","direction":"asc"}','motor local'),2));
 perform pg_temp.check_view(a->>'total'='30' and jsonb_array_length(a->'rows')=25 and jsonb_array_length(b->'rows')=5
  and a->'rows'->1->>'numero'='OS 2' and b->'rows'->0->>'numero'='OS 26','ordenação natural e paginação filtrada');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config('[]','{"column":"number","direction":"desc"}')));
 perform pg_temp.check_view(a->'rows'->0->>'numero'='OS 30','ordenação decrescente');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config('[]','{"column":"status","direction":"desc"}')));
 perform pg_temp.check_view(a->'rows'->0->>'id'=pg_temp.test_id(102)::text,'ordenação pelo catálogo de status');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config('[]','{"column":"deadline","direction":"asc"}')));
 perform pg_temp.check_view(a->'rows'->0->>'id'=pg_temp.test_id(102)::text,'ordenação de data com prazos vazios por último');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('cell','ne',pg_temp.test_id(70)::text)))));
 perform pg_temp.check_view(a->>'total'='0','célula diferente considera apenas projetos com uma alocação ativa');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('number','eq','2'),pg_temp.rule('number','eq','10')),'null','','any')));
 perform pg_temp.check_view(a->>'total'='2','combinação OU');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('deadline','empty'),pg_temp.rule('cell','empty'),
  pg_temp.rule('equipment','not_contains','gerador'),pg_temp.rule('client','eq',pg_temp.test_id(50)::text),pg_temp.rule('dueState','eq','no_deadline')))));
 perform pg_temp.check_view(a->>'total'='29','operadores de vazio, negativo e situação do prazo');
 a:=pg_temp.read(pg_temp.list_args(pg_temp.config(jsonb_build_array(pg_temp.rule('created','period','today')))));
 perform pg_temp.check_view(a->>'total'='30','período relativo à oficina');

 a:=pg_temp.pref(jsonb_build_object('action','create','id',id1,'name','Recebimento','view',view));
 perform pg_temp.check_view(a->>'id'=id1::text,'salvar');
 a:=pg_temp.pref(jsonb_build_object('action','default','id',id1,'revision',1,'enabled',true));
 perform pg_temp.check_view(a->>'id'=id1::text,'marcar padrão');
 a:=pg_temp.read(pg_temp.list_args(),1,0,1);
 perform pg_temp.check_view(a->>'selected'=id1::text and a->>'total'='1' and a->'view'=view,'padrão persiste em nova sessão');
 perform pg_temp.check_view(pg_temp.read(pg_temp.list_args(pg_temp.config()))->>'total'='30','limpar suprime padrão nesta consulta');
 perform pg_temp.check_view(pg_temp.read(pg_temp.list_args(null,1,false))->>'defaultBlocked'='true','mudança de permissão invalida padrão por célula');
 perform pg_temp.check_view(jsonb_array_length(pg_temp.read(pg_temp.list_args(),1,1)->'saved')=0,'outro usuário não recebe preferências');
 perform pg_temp.check_view(jsonb_array_length(pg_temp.read(pg_temp.list_args(),2,0)->'saved')=0,'outra oficina não recebe preferências');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','delete','id',id1,'revision',2),1)->>'error'='conflict','outro usuário não altera');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','edit','id',id1,'revision',1,'name','Antigo','view',view))->>'error'='conflict','versão obsoleta é recusada');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','edit','id',id1,'revision',2,'name','Novo','view',view))->>'id'=id1::text,'editar');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','duplicate','id',id1,'revision',3,'copy_id',id2,'name','Cópia'))->>'id'=id2::text,'duplicar');
 a:=pg_temp.read(pg_temp.list_args(null,1,true,id2));
 perform pg_temp.check_view(a->>'selected'=id2::text and a->'view'=view and a->'saved'->0->>'id'=id1::text,'aplicar cópia e preservar padrão');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','default','id',id2,'revision',1,'enabled',true))->>'id'=id2::text,'trocar padrão');
 perform pg_temp.check_view((select count(*)=1 from rm_private.project_list_views where is_default and actor_id=pg_temp.test_id(12)),'um padrão por contexto');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','default','id',id2,'revision',2,'enabled',false))->>'id'=id2::text,'remover padrão');
 perform pg_temp.check_view(pg_temp.pref(jsonb_build_object('action','delete','id',id2,'revision',3))->>'id'=id2::text,'excluir');
 a:=pg_temp.read(pg_temp.list_args());
 perform pg_temp.check_view(a->'selected'='null' and jsonb_array_length(a->'saved')=1 and a->>'total'='30','remoção e navegação sem padrão');
 delete from auth.sessions where id=pg_temp.test_id(13);
 a:=pg_temp.read(pg_temp.list_args(),1,0,1);
 perform pg_temp.check_view(a->'saved'->0->>'name'='Novo','preferência preservada após encerrar a sessão anterior');
 select pg_temp.config(jsonb_agg(pg_temp.rule('equipment','contains','motor'))) into view from generate_series(1,16);
 a:=pg_temp.read(pg_temp.list_args(view),1,0,1);
 perform pg_temp.check_view(a->>'total'='30','dezesseis condições válidas na mesma consulta');
 perform pg_temp.check_view(not has_table_privilege('authenticated','rm_private.project_list_views','SELECT')
  and not has_function_privilege('authenticated','rm_private.project_list_change_v1(jsonb,uuid,uuid)','EXECUTE'),'sem acesso direto às preferências');
end
$cases$;

select 'EM-003: filtros, datas, ordenação, paginação, preferências e isolamento validados pelo fluxo SSO.' as proof;
rollback;
