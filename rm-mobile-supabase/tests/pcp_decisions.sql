\set ON_ERROR_STOP on
begin;

create function pg_temp.pcp_id(n integer) returns uuid language sql immutable as $$
 select ('7a430000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
 select (statement_timestamp() at time zone 'America/Sao_Paulo')::date
$$;

insert into auth.users(id) values(pg_temp.pcp_id(1));
insert into public.rm_users(id,auth_user_id,nome,perfil,status)
 values(pg_temp.pcp_id(2),pg_temp.pcp_id(1),'Administrador QA','administrador','ativo');
select rm_private.workshop_adopt_bma_roots_v1(
 (select jsonb_agg(jsonb_build_object('id',pg_temp.pcp_id(n),'code',code)) from (values(10,'BMA'),(11,'BRJ'),(12,'BBH')) offices(n,code)),
 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
 (select count(*) from public.rm_projetos),(select count(*) from public.rm_celulas));
insert into public.rm_celulas(id,nome,indice)
 values(pg_temp.pcp_id(20),'Desmontagem QA',1),(pg_temp.pcp_id(21),'Montagem QA',2),
  (pg_temp.pcp_id(22),'Peritagem outra oficina QA',3);
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
 select pg_temp.pcp_id(n),pg_temp.pcp_id(case n when 22 then 11 else 10 end)
 from generate_series(20,22)n;
insert into public.rm_projetos(id,numero,nome,data_contratual,data_renegociada,data_prevista_final,status_pcp)
 values
  (pg_temp.pcp_id(30),'QA-430','Motor QA',pg_temp.today()-7,pg_temp.today()+10,pg_temp.today()+12,'executando'),
  (pg_temp.pcp_id(31),'QA-431','Outra OS QA',pg_temp.today()+12,null,pg_temp.today()+12,'executando'),
  (pg_temp.pcp_id(32),'QA-432','Projeto outra oficina QA',pg_temp.today()-3,null,null,'executando');
insert into rm_private.workshop_project_ownership(id,workshop_id)
 select pg_temp.pcp_id(n),pg_temp.pcp_id(case n when 32 then 11 else 10 end)
 from generate_series(30,32)n;
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,status,visibilidade,data_inicio,data_limite,indice,posicao)
 values
  (pg_temp.pcp_id(40),pg_temp.pcp_id(30),pg_temp.pcp_id(20),'em_dia',true,pg_temp.today()+3,pg_temp.today()+7,1,1),
  (pg_temp.pcp_id(41),pg_temp.pcp_id(30),pg_temp.pcp_id(21),'para_execu__o',true,null,null,2,2),
  (pg_temp.pcp_id(42),pg_temp.pcp_id(31),pg_temp.pcp_id(20),'pendente',true,pg_temp.today()+3,pg_temp.today()+7,1,1),
  (pg_temp.pcp_id(43),pg_temp.pcp_id(32),pg_temp.pcp_id(22),'pendente',true,null,pg_temp.today()-2,1,1);
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,status,visibilidade,indice,posicao)
 values (pg_temp.pcp_id(44),pg_temp.pcp_id(31),pg_temp.pcp_id(21),'finalizado',false,3,3);
update public.rm_celulas_projeto set bloqueada='sim',motivo_bloqueio='Inspeção QA'
 where id=pg_temp.pcp_id(41);
insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_projeto_id,ativo,status,status_cel_proj)
 values (pg_temp.pcp_id(50),pg_temp.pcp_id(30),pg_temp.pcp_id(20),pg_temp.pcp_id(40),true,'nulo','em_dia'),
  (pg_temp.pcp_id(51),pg_temp.pcp_id(30),pg_temp.pcp_id(21),pg_temp.pcp_id(41),false,'nulo','para_execu__o');
insert into rm_private.capacity_resources(id,workshop_id,name,kind,active,weekly_minutes,exceptions,updated_by)
 values (pg_temp.pcp_id(60),pg_temp.pcp_id(10),'Bancada QA','maquina',true,'[480,480,480,480,480,480,480]','[]',pg_temp.pcp_id(2));
insert into rm_private.capacity_bookings(resource_id,allocation_id,day,minutes,updated_by)
 values (pg_temp.pcp_id(60),pg_temp.pcp_id(40),pg_temp.today()+3,300,pg_temp.pcp_id(2)),
  (pg_temp.pcp_id(60),pg_temp.pcp_id(40),pg_temp.today()+4,300,pg_temp.pcp_id(2)),
  (pg_temp.pcp_id(60),pg_temp.pcp_id(42),pg_temp.today()+4,210,pg_temp.pcp_id(2)),
  (pg_temp.pcp_id(60),pg_temp.pcp_id(42),pg_temp.today()+5,210,pg_temp.pcp_id(2));

do $verify$
declare
 filters jsonb := jsonb_build_object('page',1,'cell',null,'reason',null,'approvals',true);
 scoped jsonb;
 selected jsonb;
 row_data jsonb;
begin
 scoped:=rm_private.pcp_decisions_v1(pg_temp.pcp_id(10),filters);
 if (scoped->>'total')::int<>3 or (scoped->'coverage'->>'open')::int<>3 or
    (scoped->'coverage'->>'window')::int<>2 or (scoped->'coverage'->>'reserved')::int<>2 then
  raise exception 'Unexpected project/cell scope or coverage: %',scoped;
 end if;
 select r into strict row_data from jsonb_array_elements(scoped->'rows') r where r->>'id'=pg_temp.pcp_id(40)::text;
 if row_data->'reasons'->>0<>'delivery_risk' or not (row_data->'reasons' ? 'resource_conflict') or
    row_data->>'approval' is distinct from pg_temp.pcp_id(50)::text or row_data->>'committed'<>(pg_temp.today()+10)::text then
  raise exception 'Expected forecast deviation, cross-order overload and active rule: %',row_data;
 end if;
 selected:=rm_private.pcp_decisions_v1(pg_temp.pcp_id(10),filters||jsonb_build_object('cell',pg_temp.pcp_id(21),'reason','blocked'));
 if selected->>'total'<>'1' or selected->'rows'->0->'approval'<>'null'::jsonb then
  raise exception 'Unexpected result for selected cell, reason or inactive rule: %',selected;
 end if;
 selected:=rm_private.pcp_decisions_v1(pg_temp.pcp_id(10),filters||'{"approvals":false,"reason":"approval"}');
 if selected->>'total'<>'0' then raise exception 'Approval without granted scope';end if;
 selected:=rm_private.pcp_decisions_v1(pg_temp.pcp_id(10),filters||jsonb_build_object('cell',pg_temp.pcp_id(22)));
 if selected->>'total'<>'0' or jsonb_array_length(selected->'cells')<>2 then raise exception 'Foreign cell returned';end if;
 selected:=rm_private.pcp_decisions_v1(pg_temp.pcp_id(11),filters);
 if selected->>'total'<>'1' or selected->'rows'->0->'reasons'->>0<>'overdue' then raise exception 'Unexpected alternate workshop';end if;
 begin
  perform rm_private.pcp_decisions_v1(pg_temp.pcp_id(10), filters-'reason');
  raise exception 'Malformed filters accepted';
 exception when sqlstate '22023' then null; end;
 if has_function_privilege('anon','public.rm_legacy_pcp_decisions_v1(jsonb)','execute') then raise exception 'Anonymous triage access';end if;
end
$verify$;
rollback;
