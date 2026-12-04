\set ON_ERROR_STOP on
begin;

create function pg_temp.mc_id(n int) returns uuid language sql immutable as $$
 select ('13810000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.mc_check(ok boolean,description text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAIL: %',description;end if;
end$$;
create function pg_temp.mc_context(office int) returns jsonb language sql stable as $$
 select jsonb_build_object('version',2,'application','em','channel','mobile','authority','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
  'workshop',jsonb_build_object('id',pg_temp.mc_id(office),'code',(array['BMA','BRJ','BBH'])[office],
   'name','Oficina local','active',true,'revision',1,'updated_at',statement_timestamp()),
  'principals',jsonb_build_array(
   jsonb_build_object('kind','device','issuer','https://ellpxfbsrbhblyizvbbk.supabase.co/auth/v1','subject',pg_temp.mc_id(10+office),'revision',1),
   jsonb_build_object('kind','operator','issuer','https://ellpxfbsrbhblyizvbbk.supabase.co/auth/v1','subject',pg_temp.mc_id(40+office),'revision',1)),
  'issued_at',statement_timestamp(),'expires_at',statement_timestamp()+interval '5 minutes')
$$;
create function pg_temp.mc_read(office int,mode text,cell int,project int default null,
 page int default null,search text default null,status text default null,revision text default null) returns jsonb language plpgsql as $$
declare result jsonb;
begin
 set local role service_role;
 result:=public.rm_mobile_workshop_project_cache_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
  pg_temp.mc_context(office),mode,pg_temp.mc_id(cell),pg_temp.mc_id(project),page,search,status,revision);
 reset role;return result;
exception when others then reset role;raise;
end$$;

select rm_private.workshop_adopt_bma_roots_v1((select jsonb_agg(jsonb_build_object('id',pg_temp.mc_id(n),'code',code))
 from (values(1,'BMA'),(2,'BRJ'),(3,'BBH')) offices(n,code)),
 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
 (select count(*) from public.rm_projetos),(select count(*) from public.rm_celulas));
insert into auth.users(id) select pg_temp.mc_id(10+n) from generate_series(1,2)n;
insert into auth.sessions(id,user_id) select pg_temp.mc_id(20+n),pg_temp.mc_id(10+n) from generate_series(1,2)n;
insert into public.rm_users(id,auth_user_id,nome,perfil)
 select pg_temp.mc_id(30+n),pg_temp.mc_id(10+n),'Tablet local '||n,'mobile' from generate_series(1,2)n;
insert into public.rm_users(id,nome,perfil) select pg_temp.mc_id(40+n),'Operador local '||n,'mobile' from generate_series(1,2)n;
insert into public.rm_users(id,nome,perfil) values(pg_temp.mc_id(43),'Outro colaborador autorizado','mobile');
insert into rm_private.operator_delegations(token_hash,auth_user_id,tablet_user_id,operator_id,expires_at)
 select extensions.digest(repeat(n::text,64),'sha256'),pg_temp.mc_id(10+n),pg_temp.mc_id(30+n),pg_temp.mc_id(40+n),clock_timestamp()+interval '2 days'
 from generate_series(1,2)n;
insert into public.rm_celulas(id,nome) select pg_temp.mc_id(100+n),'Célula local '||n from generate_series(1,3)n;
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
 select pg_temp.mc_id(100+n),pg_temp.mc_id(case n when 2 then 2 else 1 end) from generate_series(1,3)n;
insert into public.rm_tablet_celula_users(celula_id,identidade_id) values
 (pg_temp.mc_id(101),pg_temp.mc_id(41)),(pg_temp.mc_id(102),pg_temp.mc_id(42)),(pg_temp.mc_id(102),pg_temp.mc_id(41)),
 (pg_temp.mc_id(101),pg_temp.mc_id(43));
insert into public.rm_clientes(id,nome) values(pg_temp.mc_id(201),'Cliente local BMA'),(pg_temp.mc_id(202),'Cliente local BRJ'),
 (pg_temp.mc_id(203),'Outro cliente autorizado BMA');
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
 select 'client',pg_temp.mc_id(200+n),pg_temp.mc_id(n) from generate_series(1,2)n;
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id) values('client',pg_temp.mc_id(203),pg_temp.mc_id(1));
insert into public.rm_projetos(id,numero,nome,cliente_id,descricao_equipamento)
 select pg_temp.mc_id(300+n),'OS-CACHE-'||n,'Projeto local '||n,pg_temp.mc_id(case n when 2 then 202 else 201 end),
  case n when 28 then repeat('Equipamento ',100)||'encontrado além da primeira página' end from generate_series(1,28)n;
insert into rm_private.workshop_project_ownership(id,workshop_id)
 select pg_temp.mc_id(300+n),pg_temp.mc_id(case n when 2 then 2 else 1 end) from generate_series(1,28)n;
insert into public.rm_forms(id,titulo,ativo) values(pg_temp.mc_id(601),'Modelo local BMA',true),(pg_temp.mc_id(602),'Modelo local BRJ',true);
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
 select 'form_model',pg_temp.mc_id(600+n),pg_temp.mc_id(n) from generate_series(1,2)n;
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,posicao,status,forms_ids)
 select pg_temp.mc_id(400+n),pg_temp.mc_id(300+n),pg_temp.mc_id(case n when 2 then 102 else 101 end),true,n,
  case when n=28 then 'em_dia' else 'pendente' end::public.rm_status_cel_proj_enum,
  case n when 1 then array[pg_temp.mc_id(601)] when 2 then array[pg_temp.mc_id(602)] else '{}' end from generate_series(1,28)n;
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,posicao)
 values(pg_temp.mc_id(499),pg_temp.mc_id(301),pg_temp.mc_id(103),true,1);
insert into public.rm_questoes(id,form_id,indice,enunciado,tipo,obrigatorio) values
 (pg_temp.mc_id(701),pg_temp.mc_id(601),1,'Pergunta local','escolha__nica',true),
 (pg_temp.mc_id(702),pg_temp.mc_id(602),1,'Pergunta BRJ','texto_curto',true),
 (pg_temp.mc_id(703),pg_temp.mc_id(601),2,'Cliente','cliente',true),
 (pg_temp.mc_id(704),pg_temp.mc_id(601),3,'Colaborador','colaborador',true);
insert into public.rm_itens_questoes(id,form_id,questao_id,indice,descricao) values
 (pg_temp.mc_id(711),null,pg_temp.mc_id(701),1,'Opção histórica com vínculo pela pergunta');
insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id) values
 (pg_temp.mc_id(721),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(601)),
 (pg_temp.mc_id(722),pg_temp.mc_id(301),pg_temp.mc_id(103),pg_temp.mc_id(601));
insert into public.rm_respostas(id,registro_formulario_id,questao_id,resposta) values
 (pg_temp.mc_id(731),pg_temp.mc_id(721),pg_temp.mc_id(701),'Resultado local'),
 (pg_temp.mc_id(732),pg_temp.mc_id(722),pg_temp.mc_id(701),'Resultado de outra célula');
insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,categoria_foto,titulo,foto_url) values
 (pg_temp.mc_id(801),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(401),'obrigat_ria','Foto requerida',null),
 (pg_temp.mc_id(802),pg_temp.mc_id(301),pg_temp.mc_id(103),pg_temp.mc_id(499),'complementar','Vista frontal','https://example.invalid/photo.jpg'),
 (pg_temp.mc_id(803),pg_temp.mc_id(301),pg_temp.mc_id(103),pg_temp.mc_id(499),'complementar','Outra célula','https://example.invalid/shared.jpg');
insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_projeto_id,status)
 values(pg_temp.mc_id(901),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(401),'nulo');

do $verify$
declare first_list jsonb; base jsonb; pack jsonb; sections text[]:=array['project','forms','gallery','comments','documents','offline']; mode text;
begin
 perform pg_temp.mc_check(has_function_privilege('service_role','public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)','execute')
  and not has_function_privilege('anon','public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)','execute')
  and not has_function_privilege('authenticated','public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)','execute'),'cache RPC is private to validated server');
 first_list:=pg_temp.mc_read(1,'list',101,null,1);
 perform pg_temp.mc_check(first_list->>'cell_name'='Célula local 1' and first_list->'total'='27'::jsonb
  and jsonb_array_length(first_list->'items')=25 and not (first_list->'items'->0?'tables')
  and first_list->'items'->0->>'front_photo_url'='https://example.invalid/photo.jpg'
  and first_list->'items'->0->'pending_approval'='true'::jsonb,'page is a bounded projection with front reference and approval summary');
 perform pg_temp.mc_check(jsonb_array_length(pg_temp.mc_read(1,'list',101,null,2)->'items')=2
  and pg_temp.mc_read(1,'list',101,null,1,'além da primeira página','em_dia')->'items'->0->>'project_id'=pg_temp.mc_id(328)::text
  and char_length(pg_temp.mc_read(1,'list',101,328,1)->'items'->0->>'equipment')=1000
  and pg_temp.mc_read(1,'list',101,null,1,null,'waiting')->'total'='1'::jsonb,'search and status filter the whole cell before projecting a bounded summary');
 perform pg_temp.mc_check(pg_temp.mc_read(1,'list',101,328,1)->'total'='1'::jsonb
  and pg_temp.mc_read(1,'list',101,302,1) is null and pg_temp.mc_read(1,'list',102,null,1) is null
  and pg_temp.mc_read(2,'list',102,null,1)->'items'->0->>'project_id'=pg_temp.mc_id(302)::text,'exact lookup and BRJ list enforce current office');
 foreach mode in array sections loop
  perform pg_temp.mc_check(pg_temp.mc_read(1,mode,101,302) is null and pg_temp.mc_read(1,mode,103,301) is null
   and pg_temp.mc_read(2,mode,102,301) is null and pg_temp.mc_read(2,mode,102,302)->'tables'->'rm_projetos'->0->>'id'=pg_temp.mc_id(302)::text,
   mode||' enforces workshop and operator cell allocation');
 end loop;
 base:=pg_temp.mc_read(1,'project',101,301);
 perform pg_temp.mc_check(not (base->'tables'?'rm_respostas') and not (base->'tables'?'rm_fotos')
  and not (base->'tables'?'rm_documentos') and base->'tables'->'rm_aprovacoes_etapas'->0->>'id'=pg_temp.mc_id(901)::text,
  'base details do not include unrelated sections');
 pack:=pg_temp.mc_read(1,'offline',101,301);
 perform pg_temp.mc_check(pack->>'revision'~'^[a-f0-9]{64}$' and pack->'unchanged'='false'::jsonb
  and jsonb_array_length(pack->'tables'->'rm_forms')=1 and jsonb_array_length(pack->'tables'->'rm_fotos')=3
  and pack->'tables'->'rm_fotos'->0->>'id'=pg_temp.mc_id(801)::text and pack->'tables'->'rm_fotos'->0->'foto_url'='null'::jsonb
  and pack->'tables'->'rm_fotos'->1->>'celula_nome'='Célula local 3'
  and pack->'tables'->'rm_itens_questoes'->0->>'form_id'=pg_temp.mc_id(601)::text
  and jsonb_array_length(pack->'tables'->'rm_respostas')=1 and pack->'tables'->'rm_respostas'->0->>'resposta'='Resultado local'
  and pack->'tables'->'rm_docs'='[]'::jsonb
  and pack->'tables'->'rm_comentarios'='[]'::jsonb and not (pack->'tables'->'rm_users'->0?'matricula'),
  'offline snapshot includes complete local requirements, lineage, redacted users and authoritative empties');
 perform pg_temp.mc_check(jsonb_array_length(base->'tables'->'rm_clientes')=1 and jsonb_array_length(base->'tables'->'rm_users')=1
  and pack->'tables'->'rm_clientes' @> jsonb_build_array(jsonb_build_object('id',pg_temp.mc_id(203)))
  and pack->'tables'->'rm_users' @> jsonb_build_array(jsonb_build_object('id',pg_temp.mc_id(43)))
  and not (pack->'tables'->'rm_clientes' @> jsonb_build_array(jsonb_build_object('id',pg_temp.mc_id(202))))
  and not (pack->'tables'->'rm_users' @> jsonb_build_array(jsonb_build_object('id',pg_temp.mc_id(42)))),
  'client and collaborator questions have authorized choices offline without leaking another office');
 perform pg_temp.mc_check(pg_temp.mc_read(1,'offline',101,301,null,null,null,pack->>'revision')->'unchanged'='true'::jsonb
  and pg_temp.mc_read(1,'offline',101,301,null,null,null,pack->>'revision')->'tables'='{}'::jsonb
  and pg_temp.mc_read(1,'forms',101,301,null,null,null,pack->>'revision')->'unchanged'='false'::jsonb,
  'revision binds complete unchanged data to one section');
 insert into public.rm_comentarios(id,projeto_id,celula_id,cadastrado_por_id,evento)
  values(pg_temp.mc_id(911),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(41),'Comentário local');
 perform pg_temp.mc_check(pg_temp.mc_read(1,'offline',101,301)->>'revision'<>pack->>'revision'
  and pg_temp.mc_read(1,'comments',101,301)->'tables'->'rm_comentarios'->0->>'evento'='Comentário local'
  and pg_temp.mc_read(1,'project',101,301)->>'revision'=base->>'revision','comment refresh changes only the relevant snapshots');
end
$verify$;

select 'PASS: scoped Android summaries, section hydration and offline project snapshots' result;

create function pg_temp.mc_cover(office int,cell int,project int,photo int) returns jsonb language plpgsql as $$
declare result jsonb;
begin
 set local role service_role;
 result:=public.rm_set_mobile_project_photo_cover_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),
  repeat(office::text,64),pg_temp.mc_context(office),pg_temp.mc_id(cell),pg_temp.mc_id(project),pg_temp.mc_id(photo));
 reset role;return result;
exception when others then reset role;raise;
end$$;

do $covers$
declare receipt jsonb; detail jsonb; card jsonb;
begin
 perform pg_temp.mc_check(not has_function_privilege('authenticated',
  'public.rm_set_mobile_project_photo_cover_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid)','execute')
  and not has_table_privilege('service_role','rm_private.project_photo_covers','update'),'cover writes require the validated RPC');
 card:=pg_temp.mc_read(1,'list_cover',101,301,1)->'items'->0;
 perform pg_temp.mc_check(card->>'cover_photo_url'='https://example.invalid/photo.jpg'
  and not (pg_temp.mc_read(1,'list',101,301,1)->'items'->0?'cover_photo_url'),'frontal default and older client compatibility');
 detail:=pg_temp.mc_read(1,'gallery',101,301);
 perform pg_temp.mc_check(detail->'tables'->'rm_projetos'->0->'foto_capa_id'='null'::jsonb,'gallery exposes the unset cover');
 receipt:=pg_temp.mc_cover(1,101,301,803);
 perform pg_temp.mc_check(receipt->>'photo_id'=pg_temp.mc_id(803)::text and receipt=pg_temp.mc_cover(1,101,301,803),
  'selecting a registered photo from the project is safe to retry');
 card:=pg_temp.mc_read(1,'list_cover',101,301,1)->'items'->0;
 perform pg_temp.mc_check(card->>'cover_photo_url'='https://example.invalid/shared.jpg' and card->>'front_photo_url'='https://example.invalid/photo.jpg',
  'explicit cover wins while the frontal reference stays intact');
 perform pg_temp.mc_check(pg_temp.mc_read(1,'gallery',101,301,null,null,null,detail->>'revision')->'tables'->'rm_projetos'->0->>'foto_capa_id'=pg_temp.mc_id(803)::text
  and pg_temp.mc_read(1,'offline',101,301)->'tables'->'rm_projetos'->0->>'foto_capa_id'=pg_temp.mc_id(803)::text,
  'the cover changes the gallery revision and is available in offline packaging');
 begin
  perform pg_temp.mc_cover(2,102,301,803);
  raise exception 'Another workshop updated the cover';
 exception when insufficient_privilege then null;
 end;
 begin
  perform pg_temp.mc_cover(1,103,301,803);
  raise exception 'A cell without operator access updated the cover';
 exception when insufficient_privilege then null;
 end;
 begin
  perform pg_temp.mc_cover(1,101,303,803);
  raise exception 'A photo from another project was selected';
 exception when insufficient_privilege then null;
 end;
 begin
  perform pg_temp.mc_cover(1,101,301,801);
  raise exception 'An unfilled photo slot was selected';
 exception when insufficient_privilege then null;
 end;
 begin
  update public.rm_celulas_projeto set status='finalizado' where id=pg_temp.mc_id(401);
  perform pg_temp.mc_cover(1,101,301,802);
  raise exception 'A finalized cell accepted a cover change';
 exception when sqlstate 'PT409' then null;
 end;
 begin
  update public.rm_fotos set foto_url='http://example.invalid/obsolete.jpg' where id=pg_temp.mc_id(803);
  perform pg_temp.mc_check(pg_temp.mc_read(1,'list_cover',101,301,1)->'items'->0->>'cover_photo_url'='https://example.invalid/photo.jpg',
   'obsolete cover falls back to a frontal photo');
  perform pg_temp.mc_check(pg_temp.mc_read(1,'gallery',101,301)->'tables'->'rm_projetos'->0->'foto_capa_id'='null'::jsonb,
   'obsolete selection is unavailable in the gallery');
  raise exception 'Rollback the test change' using errcode='P0002';
 exception when sqlstate 'P0002' then null;
 end;
end
$covers$;
select 'PASS: selected project covers, frontal fallback, obsolete covers and access checks' result;

insert into auth.users(id) values(pg_temp.mc_id(19));
insert into public.rm_users(id,auth_user_id,nome,perfil)
 values(pg_temp.mc_id(39),pg_temp.mc_id(19),'Gestão local','administrador');

do $comments$
declare office int; other_office int; protocol uuid; params jsonb; args jsonb; receipt jsonb; replay jsonb; actor uuid;
 operation constant text:='rm_add_cell_comment_v1';
begin
 for office in 1..2 loop
  other_office:=3-office;
  protocol:=gen_random_uuid();
  actor:=pg_temp.mc_id(40+office);
  params:=jsonb_build_object('p_celula_projeto_id',pg_temp.mc_id(400+office),'p_comentario','Comentário da operação '||office);
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(10+office)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(20+office),'aal','aal1')::text,true);
  begin
   perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),gen_random_uuid(),operation,jsonb_set(params,'{p_celula_projeto_id}',to_jsonb(pg_temp.mc_id(400+other_office))));
   raise exception 'Uma oficina obteve autorização para gravar comentário na outra.';
  exception when insufficient_privilege then null;
  end;
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
   pg_temp.mc_context(office),protocol,operation,params);
  set local role authenticated;
  receipt:=public.rm_mobile_workshop_mutate_v1(protocol,operation,params,repeat(office::text,64));
  reset role;
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
   pg_temp.mc_context(office),protocol,operation,params);
  set local role authenticated;
  replay:=public.rm_mobile_workshop_mutate_v1(protocol,operation,params,repeat(office::text,64));
  reset role;
  perform pg_temp.mc_check(replay=receipt||'{"idempotent_replay":true}'::jsonb
   and receipt->'confirmacao'->>'operador_id'=actor::text
   and (select count(*)=1 from public.rm_comentarios where evento=params->>'p_comentario'),
   'o protocolo confirma comentário único com o autor do dispositivo validado');
  perform pg_temp.mc_check(exists(select 1 from jsonb_array_elements(
   pg_temp.mc_read(office,'comments',100+office,300+office)->'tables'->'rm_comentarios') row
   where row->>'id'=receipt->>'comentario_id' and row->>'evento'=params->>'p_comentario'),
   'a leitura operacional recupera o comentário gravado');
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(19)::text,true);
  args:=jsonb_build_object('p_project_id',pg_temp.mc_id(300+office),'p_filters','{}'::jsonb);
  perform pg_temp.mc_check(exists(select 1 from jsonb_array_elements(
   rm_private.workshop_project_dossier_read_v1('project_comments',args,pg_temp.mc_id(office))->'items') row
   where row->>'id'=receipt->>'comentario_id' and row->>'author_name'='Operador local '||office
    and row->>'evento'=params->>'p_comentario')
   and rm_private.workshop_project_dossier_read_v1('project_comments',args,pg_temp.mc_id(other_office)) is null,
   'o dossiê da oficina exibe o comentário e o autor e a outra oficina não consulta o projeto');
 end loop;
end
$comments$;
select 'PASS: two offices share confirmed operator comments with the scoped management dossier' result;

savepoint approval_contract;
do $approval_contract$
declare
 office int; stage uuid; step int; protocol uuid; args jsonb; receipt jsonb; retry jsonb; snapshot jsonb;
 project uuid; cell uuid; allocation uuid; actor uuid; observation text;
 choice text; expected text; allowed jsonb;
 operation constant text:='rm_transition_stage_approval_v1';
begin
 perform pg_temp.mc_check(not has_function_privilege('authenticated','public.rm_online_stage_approvals_v1(uuid,uuid,text,jsonb,uuid,uuid,boolean)','execute')
  and not has_function_privilege('anon','public.rm_authorize_online_stage_approval_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,uuid,jsonb)','execute'),
  'a consulta e a emissão da autorização são exclusivas do servidor');
 update public.rm_registros_formulario set status='direcionado' where id in(pg_temp.mc_id(721),pg_temp.mc_id(722));
 for office in 1..2 loop
  project:=pg_temp.mc_id(300+office); cell:=pg_temp.mc_id(100+office);
  allocation:=pg_temp.mc_id(400+office); actor:=pg_temp.mc_id(40+office);
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(10+office)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(20+office),'aal','aal1')::text,true);
  insert into public.rm_tablet_celula_users(celula_id,identidade_id) values(cell,pg_temp.mc_id(30+office)) on conflict do nothing;
  if office=2 then
   update public.rm_users set perfil_assinante=array['aprovador']::public.rm_perfil_assinante_enum[] where id=actor;
  end if;
  snapshot:=public.rm_online_stage_approvals_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
   pg_temp.mc_context(office),cell,project,true);
  perform pg_temp.mc_check(snapshot->>'formCount'='1' and (snapshot->>'revisions')::int=2-office
   and not snapshot?|'{"history","stages","answers"}'::text[], 'o resumo retorna somente a contagem da alocação');
  perform pg_temp.mc_check(public.rm_online_stage_approvals_v1(pg_temp.mc_id(13-office),pg_temp.mc_id(23-office),repeat((3-office)::text,64),
   pg_temp.mc_context(3-office),cell,project,true) is null,'a contagem não atravessa oficinas');
  for step in 1..2 loop
   stage:=pg_temp.mc_id(920+10*office+step);
   choice:=case when step=1 then 'liberar' when office=1 then 'retornar' else 'aprovar' end;
   expected:=case when choice='retornar' then 'reprovado' else 'aprovado' end;
   observation:=case when choice='retornar' then 'Motivo do ensaio de retorno' end;
   update public.rm_celulas_projeto set visibilidade=true,
    status=case when choice='retornar' then 'retornado' else 'pendente' end::public.rm_status_cel_proj_enum where id=allocation;
   insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_destino_id,celula_projeto_id,status,status_cel_proj,aprovadores_ids,aprovadores_retorno_ids)
   values(stage,project,cell,case when choice='retornar' then pg_temp.mc_id(103) end,allocation,'nulo',case when step=1 then 'pendente' else 'retornado' end::public.rm_status_cel_proj_enum,
    case when office=1 and step=1 then array[actor] else '{}'::uuid[] end,
    case when choice='retornar' then array[actor] else '{}'::uuid[] end);

   snapshot:=public.rm_online_stage_approvals_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),cell,project);
   select s->'actions' into allowed from jsonb_array_elements(snapshot->'stages') s where s->>'id'=stage::text;
   perform pg_temp.mc_check(allowed=jsonb_build_array(choice),'a escolha segue a etapa, o status atual e o papel do operador');
   perform pg_temp.mc_check(public.rm_online_stage_approvals_v1(pg_temp.mc_id(13-office),pg_temp.mc_id(23-office),repeat((3-office)::text,64),
    pg_temp.mc_context(3-office),cell,project) is null,'outra oficina não consulta a etapa ou o histórico');

   protocol:=gen_random_uuid();
   args:=jsonb_build_object('p_aprovacao_etapa_id',stage,'p_acao',choice,'p_observacao',observation,
    'p_expected_movement',public.rm_stage_movement_preview_v1(stage,choice)->>'version');
   begin
    perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(13-office),pg_temp.mc_id(23-office),repeat((3-office)::text,64),
     pg_temp.mc_context(3-office),cell,project,allocation,protocol,args);
    raise exception 'A decisão atravessou a oficina.';
   exception when insufficient_privilege or no_data_found then null;end;
   if choice='retornar' then
    begin
     perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
      pg_temp.mc_context(office),cell,project,allocation,protocol,args||'{"p_observacao":" "}'::jsonb);
     raise exception 'Retorno sem motivo aceito.';
    exception when invalid_parameter_value then null;end;
   end if;
   perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),cell,project,allocation,protocol,args);
   set local role authenticated;
   receipt:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
   reset role;
   perform pg_temp.mc_check(receipt->>'novo_status_etapa'=expected and receipt->>'acao'=choice
    and receipt->>'aprovacao_etapa_id'=stage::text and receipt->'confirmacao'->>'operador_id'=actor::text
    and receipt->'confirmacao'->>'oficina_id'=pg_temp.mc_id(office)::text,'recibo confirma ação, etapa, autoria e oficina');

   perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),cell,project,allocation,protocol,args);
   set local role authenticated;
   retry:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
   reset role;
   perform pg_temp.mc_check(retry=receipt||'{"idempotent_replay":true}'::jsonb,'decisão registrada aceita a mesma retentativa');
   begin
    perform public.rm_authorize_online_stage_approval_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
     pg_temp.mc_context(office),cell,project,allocation,gen_random_uuid(),args);
    raise exception 'A decisão pôde ser registrada novamente com outro protocolo.';
   exception when sqlstate 'PT412' then null;end;
   snapshot:=public.rm_online_stage_approvals_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),cell,project);
   perform pg_temp.mc_check((snapshot->>'available')::boolean=(office=1)
    and jsonb_array_length(snapshot->'history')=step
    and snapshot->'history'->0->>'author'='Operador local '||office
    and snapshot->'history'->0->'movement'->>'stageId'=stage::text,
    'histórico e autoria permanecem disponíveis após a decisão, inclusive em alocação oculta');
   perform pg_temp.mc_check((select count(*) from public.rm_logs_aprovacao l where l.projeto_id=project and l.celula_id=cell)=step,
    'a escrita do Android deixa histórico único para o portal');
  end loop;
 end loop;
end
$approval_contract$;
select 'PASS: browser stage approvals use the Android decisions, history and exact retries' result;
rollback to savepoint approval_contract;
release savepoint approval_contract;
\ir budget_release_contract.sql

savepoint execution_contract;
insert into auth.users(id) values(pg_temp.mc_id(18));
insert into public.rm_users(id,auth_user_id,nome,perfil,status)
 values(pg_temp.mc_id(38),pg_temp.mc_id(18),'Gestão local dos apontamentos','administrador','ativo');
do $execution_contract$
declare
 office int; sequence int; allocation uuid; session_id uuid; protocol uuid; prior uuid; stale uuid;
 kind text; state text; args jsonb; result jsonb; replay jsonb; snapshot jsonb; filters jsonb; portal jsonb;
 operation constant text:='rm_record_execution_event_v1';
begin
 for office in 1..2 loop
  allocation:=pg_temp.mc_id(400+office); session_id:=gen_random_uuid(); prior:=null;
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(10+office)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(20+office),'aal','aal1')::text,true);
  for sequence in 1..4 loop
   protocol:=gen_random_uuid();
   kind:=(array['start','pause','resume','finish'])[sequence];
   state:=(array['running','paused','running','finished'])[sequence];
   args:=jsonb_build_object('p_session_id',session_id,'p_allocation_id',allocation,'p_previous_event_id',prior,
    'p_kind',kind,'p_occurred_at',clock_timestamp(),'p_pause_reason',case when kind='pause' then 'intervalo' end,
    'p_note',null,'p_effort_minutes',case when kind='finish' then 20 end,'p_operador_id',pg_temp.mc_id(40+office));
   perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),protocol,operation,args);
   set local role authenticated;
   result:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
   reset role;
   perform pg_temp.mc_check(result->>'disposition'='accepted' and result->>'event_id'=protocol::text
    and result->>'session_id'=session_id::text and result->>'projeto_id'=pg_temp.mc_id(300+office)::text
    and result->'confirmacao'->>'operador_id'=pg_temp.mc_id(40+office)::text
    and result->'confirmacao'->>'oficina_id'=pg_temp.mc_id(office)::text,
    'o apontamento foi confirmado com a autoria e a oficina do operador');
   perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),protocol,operation,args);
   set local role authenticated;
   replay:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
   reset role;
   perform pg_temp.mc_check(replay=result||'{"idempotent_replay":true}'::jsonb,'a repetição exata manteve o recibo');
   snapshot:=public.rm_mobile_workshop_execution_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),allocation)->'snapshot';
   perform pg_temp.mc_check(snapshot->'session'->>'state'=state and (snapshot->>'events_total')::int=sequence,
    'o contrato do Android retornou estado e histórico sem eventos duplicados');
   if sequence=1 then stale:=protocol; end if;
   prior:=protocol;
  end loop;
  perform pg_temp.mc_check(snapshot->'session'->>'confirmed_minutes'='20'
   and (select a.status='pendente' from public.rm_celulas_projeto a where a.id=allocation),
   'os minutos declarados foram registrados e a alocação conservou o status');
  protocol:=gen_random_uuid();
  args:=args||jsonb_build_object('p_previous_event_id',stale,'p_kind','pause','p_pause_reason','intervalo',
   'p_effort_minutes',null,'p_occurred_at',clock_timestamp());
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
   pg_temp.mc_context(office),protocol,operation,args);
  set local role authenticated;
  result:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
  reset role;
  perform pg_temp.mc_check(result->>'disposition'='review' and result->>'review_reason'='previous_event_mismatch',
   'uma ação de outra aba com sequência antiga foi preservada para revisão');
  filters:=jsonb_build_object('project_id',null,'cell_id',null,'session_id',session_id,'include_closed',true);
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(18)::text,true);
  portal:=rm_private.workshop_execution_snapshot_v1(filters,pg_temp.mc_id(office));
  perform pg_temp.mc_check(portal->'detail'->'session'->>'state'='finished'
   and portal->'detail'->'session'->>'operator_id'=pg_temp.mc_id(40+office)::text
   and portal->'detail'->>'events_total'='5' and portal->'detail'->'session'->>'needs_review'='true'
   and rm_private.workshop_execution_snapshot_v1(filters,pg_temp.mc_id(3-office)) is null,
   'o portal recebe apenas o histórico da oficina de origem e conserva o estado confirmado');
  begin
   perform public.rm_mobile_workshop_execution_v1(pg_temp.mc_id(13-office),pg_temp.mc_id(23-office),repeat((3-office)::text,64),
    pg_temp.mc_context(3-office),allocation);
   raise exception 'Leitura cruzada de execução aceita.';
  exception when no_data_found then null;
  end;
  begin
   perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(13-office),pg_temp.mc_id(23-office),repeat((3-office)::text,64),
    pg_temp.mc_context(3-office),gen_random_uuid(),operation,args||jsonb_build_object('p_operador_id',pg_temp.mc_id(43-office)));
   raise exception 'Gravação cruzada de execução aceita.';
  exception when insufficient_privilege or no_data_found then null;
  end;
 end loop;
end
$execution_contract$;
select 'PASS: four execution transitions and exact retries remain scoped to two offices' result;
rollback to savepoint execution_contract;
release savepoint execution_contract;

savepoint photo_contract;
do $photo_contract$
declare office int; protocol uuid; selection uuid; reserved jsonb; stored jsonb; plan jsonb;
 reference text; path text; payload jsonb; resolved jsonb; receipt jsonb; replay jsonb; args jsonb;
 digest constant text:=repeat('a',64); operation constant text:='rm_record_cell_photo_v1';
begin
 foreach office in array array[1,2,2] loop
  protocol:=gen_random_uuid();
  selection:=case when office=1 then pg_temp.mc_id(801) end;
  reference:='file:///browser-operation/'||protocol||'.png';
  payload:=jsonb_build_object('p_foto_id',selection,'p_projeto_id',pg_temp.mc_id(300+office),
   'p_celula_id',pg_temp.mc_id(100+office),'p_celula_projeto_id',pg_temp.mc_id(400+office),'p_foto_url',reference,
   'p_legenda','Registro controlado','p_titulo',case when office=2 then 'Foto complementar' end,
   'p_cadastro_foto_id',null,'p_categoria_foto',case when office=1 then 'obrigat_ria' else 'complementar' end,
   'p_operador_id',pg_temp.mc_id(40+office));
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(10+office)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(20+office),'aal','aal1')::text,true);
  begin
   perform public.rm_mobile_workshop_upload_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),pg_temp.mc_context(office),
    pg_temp.mc_id(3-office),protocol,operation,payload,protocol,'photo',reference,'image/png',112,digest,false);
   raise exception 'A autorização aceitou outra oficina de origem.';
  exception when insufficient_privilege then null;
  end;
  reserved:=public.rm_mobile_workshop_upload_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),pg_temp.mc_context(office),
   pg_temp.mc_id(office),protocol,operation,payload,protocol,'photo',reference,'image/png',112,digest,false);
  path:=reserved->>'path';
  perform pg_temp.mc_check(reserved->>'stored'='false' and path='mobile-oficina/'||pg_temp.mc_id(office)||'/'||protocol||'/'||protocol||'.png',
   'reserva pertence à oficina e ao protocolo');
  insert into storage.objects(bucket_id,name,metadata,user_metadata)
   values('rm-documentos',path,'{"size":112,"mimetype":"image/png"}',jsonb_build_object('sha256',digest));
  stored:=public.rm_mobile_workshop_upload_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),pg_temp.mc_context(office),
   pg_temp.mc_id(office),protocol,operation,payload,protocol,'photo',reference,'image/png',112,digest,true);
  perform pg_temp.mc_check(stored->>'stored'='true' and stored->>'path'=path,'armazenamento confirmou o arquivo');
  resolved:=jsonb_set(payload,'{p_foto_url}',to_jsonb('https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||path));
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),protocol,operation,resolved);
  set local role authenticated;
  receipt:=public.rm_mobile_workshop_mutate_v1(protocol,operation,resolved,repeat(office::text,64));
  reset role;
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),repeat(office::text,64),
    pg_temp.mc_context(office),protocol,operation,resolved);
  set local role authenticated;
  replay:=public.rm_mobile_workshop_mutate_v1(protocol,operation,resolved,repeat(office::text,64));
  reset role;
  perform pg_temp.mc_check(replay=receipt||'{"idempotent_replay":true}'::jsonb
   and receipt->'confirmacao'->>'operador_id'=pg_temp.mc_id(40+office)::text
   and (select count(*)=1 from public.rm_fotos f where f.foto_url=resolved->>'p_foto_url'
     and f.projeto_id=pg_temp.mc_id(300+office) and f.celula_id=pg_temp.mc_id(100+office)
     and f.modified_by_id=pg_temp.mc_id(40+office))
   and (office=2 or receipt->>'foto_id'=selection::text),
   'gravação única conserva autoria, categoria e item obrigatório original');
  args:=jsonb_build_object('protocol',protocol,'forms',false,'photos',true,'approvals',false,'planning',false);
  plan:=rm_private.workshop_android_protocol_v1(args,pg_temp.mc_id(office));
  perform pg_temp.mc_check(plan->>'project_id'=pg_temp.mc_id(300+office)::text and plan->>'phase'='confirmed'
   and plan->>'last_retry_at' is not null and rm_private.workshop_android_protocol_v1(args,pg_temp.mc_id(3-office)) is null,
   'o painel de protocolos encontra o registro apenas na oficina de origem');
 end loop;
 perform pg_temp.mc_check((select count(distinct f.id)=2 and count(distinct f.foto_url)=2
  from public.rm_fotos f where f.projeto_id=pg_temp.mc_id(302) and f.celula_id=pg_temp.mc_id(102)
   and f.categoria_foto='complementar' and f.titulo='Foto complementar'),
  'different complementary photos with the same title each retain their own acknowledged file');
end
$photo_contract$;
select 'PASS: scoped photo upload, exact replay and distinct complementary photos with the same title' result;
rollback to savepoint photo_contract;
release savepoint photo_contract;

\ir mobile_inspection_draft_contract.sql

insert into public.rm_equipamentos(id,projeto_id,descricao,numero_serie,potencia,grau_ip)
 values(pg_temp.mc_id(920),pg_temp.mc_id(301),'Descrição cadastrada no equipamento','Serial isolado','80 kW','IP55');
update public.rm_projetos set equipamento_id=pg_temp.mc_id(920),nota_fiscal='NF-ISOLADA',
 arquivo_nota_fiscal_url='https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/qa/invoice.pdf',
 data_contratual='2026-11-30 13:15:00+00'
 where id=pg_temp.mc_id(301);
update public.rm_celulas_projeto set responsavel_id=pg_temp.mc_id(41),horas_previstas=4.5,motivo_bloqueio='Inspeção pendente',bloqueada='sim'
 where id=pg_temp.mc_id(401);
insert into public.rm_docs(id,projeto_id,nome,arquivo_url)
 values(pg_temp.mc_id(921),pg_temp.mc_id(301),'Manual isolado',
 'https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/qa/manual.pdf');
insert into public.rm_documentos(id,projeto_id,nome,arquivo_url)
 values(pg_temp.mc_id(922),pg_temp.mc_id(301),'Relatório isolado',null);

do $details$
declare detail jsonb; docs jsonb; gallery jsonb; media jsonb; foreign_media jsonb; urls text[];
begin
 detail:=pg_temp.mc_read(1,'project',101,301)->'tables';
 docs:=pg_temp.mc_read(1,'documents',101,301)->'tables';
 gallery:=pg_temp.mc_read(1,'gallery',101,301)->'tables';
 perform pg_temp.mc_check(detail->'rm_projetos'->0->>'nota_fiscal'='NF-ISOLADA'
  and detail->'rm_equipamentos'->0->>'potencia'='80 kW'
  and detail->'rm_equipamentos'->0->>'grau_ip'='IP55'
  and detail->'rm_clientes'->0->>'nome'='Cliente local BMA'
  and detail->'rm_celulas_projeto'->0->>'motivo_bloqueio'='Inspeção pendente'
  and detail->'rm_celulas_projeto'->0->>'responsavel_id'=pg_temp.mc_id(41)::text,
  'o mesmo snapshot usado no Android tem identificação, datas, equipamento e execução');
 perform pg_temp.mc_check(docs->'rm_docs'->0->>'nome'='Manual isolado' and docs->'rm_documentos'->0->>'nome'='Relatório isolado'
  and pg_temp.mc_read(2,'documents',101,301) is null and pg_temp.mc_read(2,'project',101,301) is null
  and pg_temp.mc_read(2,'gallery',101,301) is null,
  'o detalhe, os documentos e as fotos exigem oficina e célula do projeto');
 urls:=array[docs->'rm_projetos'->0->>'arquivo_nota_fiscal_url',docs->'rm_docs'->0->>'arquivo_url',
  (select f->>'foto_url' from jsonb_array_elements(gallery->'rm_fotos') f where f->>'id'=pg_temp.mc_id(802)::text)];
 media:=public.rm_mobile_workshop_media_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),urls);
 foreign_media:=public.rm_mobile_workshop_media_v1(pg_temp.mc_id(12),pg_temp.mc_id(22),repeat('2',64),pg_temp.mc_context(2),urls);
 perform pg_temp.mc_check(jsonb_array_length(media->'files')=3
  and (select count(*)=2 from jsonb_array_elements(media->'files') f where f->>'source'='document')
  and (select count(*)=1 from jsonb_array_elements(media->'files') f where f->>'source'='project_photo')
  and foreign_media->'files'='[]'::jsonb,'somente a oficina de origem pode resolver os arquivos e as fotos');
 begin
  update public.rm_celulas_projeto set status='finalizado',visibilidade=false where id=pg_temp.mc_id(401);
  media:=public.rm_mobile_workshop_media_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),urls);
  perform pg_temp.mc_check(jsonb_array_length(media->'files')=1 and media->'files'->0->>'source'='project_photo'
   and media->'files'->0->>'url'=urls[3],'photos stay readable in finalized cells without broadening document access');
  raise exception 'Rollback the test change' using errcode='P0002';
 exception when sqlstate 'P0002' then null;
 end;
end
$details$;
select 'PASS: native project details and media signing sources scoped in two offices' result;

create function pg_temp.mc_write_status(office int, protocol uuid, allocation int, next_status text) returns jsonb
language plpgsql as $$
declare args jsonb:=jsonb_build_object('p_celula_projeto_id',pg_temp.mc_id(allocation),'p_status',next_status);
 operation constant text:='rm_update_cell_status_v1'; result jsonb;
begin
 perform set_config('request.jwt.claim.sub',pg_temp.mc_id(10+office)::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(20+office),'aal','aal1')::text,true);
 perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),
  repeat(office::text,64),pg_temp.mc_context(office),protocol,operation,args);
 set local role authenticated;
 result:=public.rm_mobile_workshop_mutate_v1(protocol,operation,args,repeat(office::text,64));
 reset role;
 return result;
exception when others then reset role; raise;
end$$;

update public.rm_registros_formulario set preenchido=false where id=pg_temp.mc_id(721);
insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,categoria_foto,titulo)
 values(pg_temp.mc_id(804),pg_temp.mc_id(302),pg_temp.mc_id(102),pg_temp.mc_id(402),'obrigat_ria','Foto requerida BRJ');

do $statuses$
declare office int; protocol uuid; receipt jsonb; replay jsonb; plan jsonb; args jsonb; snapshot jsonb; allocation uuid;
begin
 for office in 1..2 loop
  protocol:=gen_random_uuid();
  allocation:=pg_temp.mc_id(400+office);
  begin
   perform pg_temp.mc_write_status(office,gen_random_uuid(),403-office,'em_dia');
   raise exception 'Status da outra oficina alterado.';
  exception when insufficient_privilege then null;
  end;
  begin
   perform pg_temp.mc_write_status(office,protocol,400+office,'finalizado');
   raise exception 'A célula foi finalizada com formulário pendente.';
  exception when invalid_parameter_value then
   if position('formulários vinculados' in sqlerrm)=0 then raise; end if;
  end;

  if office=1 then
   update public.rm_registros_formulario set preenchido=true where id=pg_temp.mc_id(721);
  else
   insert into public.rm_registros_formulario(projeto_id,celula_id,form_id)
    values(pg_temp.mc_id(302),pg_temp.mc_id(102),pg_temp.mc_id(602));
  end if;
  begin
   perform pg_temp.mc_write_status(office,protocol,400+office,'finalizado');
   raise exception 'A célula foi finalizada com foto obrigatória pendente.';
  exception when invalid_parameter_value then
   if position('fotos obrigatórias' in sqlerrm)=0 then raise; end if;
  end;
  update public.rm_fotos set foto_url='https://example.invalid/required.png'
   where projeto_id=pg_temp.mc_id(300+office) and celula_id=pg_temp.mc_id(100+office) and categoria_foto='obrigat_ria';
  receipt:=pg_temp.mc_write_status(office,protocol,400+office,'finalizado');
  if office=2 then
   perform pg_temp.mc_check(pg_temp.mc_read(office,'list',100+office,300+office,1)->'items'->0->>'status'='finalizado',
    'finalização sem aprovações conserva a alocação para consulta');
   snapshot:=public.rm_mobile_workshop_execution_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),
    repeat(office::text,64),pg_temp.mc_context(office),allocation)->'snapshot';
   perform pg_temp.mc_check(snapshot->'allocation'->>'id'=allocation::text and snapshot->'allocation'->>'visible'='false'
    and snapshot->>'operator_id'=pg_temp.mc_id(40+office)::text,'a alocação ainda pode ser autenticada para confirmar o protocolo');
  end if;
  replay:=pg_temp.mc_write_status(office,protocol,400+office,'finalizado');
  perform pg_temp.mc_check(replay=receipt||'{"idempotent_replay":true}'::jsonb and receipt->>'status'='finalizado'
   and receipt->'confirmacao'->>'oficina_id'=pg_temp.mc_id(office)::text
   and receipt->'confirmacao'->>'operador_id'=pg_temp.mc_id(40+office)::text
   and exists(select 1 from public.rm_celulas_projeto a where a.id=allocation and a.modified_by_id=pg_temp.mc_id(40+office)
    and a.status_historico=array['finalizado']::public.rm_status_cel_proj_enum[] and a.data_fim_real is not null),
   'reenvio do mesmo protocolo mantém uma alteração de status e a autoria original');

  args:=jsonb_build_object('q','OS-CACHE-'||office,'status','finalizado','cell',pg_temp.mc_id(100+office),'page',1,'project_details',true);
  plan:=rm_private.workshop_project_read_data_v1('planning_list',args,pg_temp.mc_id(office));
  perform pg_temp.mc_check(plan->'rows'->0->>'id'=allocation::text and plan->'rows'->0->>'status'='finalizado'
   and rm_private.workshop_project_read_data_v1('planning_list',args,pg_temp.mc_id(3-office))->'rows'='[]'::jsonb,
   'o Planejamento administrativo exibe o novo status somente na oficina da alocação');

  update public.rm_projetos set data_real_de_entrega='2026-11-20T12:00:00Z',status_pcp='finalizando_para_faturar'
    where id=pg_temp.mc_id(300+office);
  perform pg_temp.mc_check(pg_temp.mc_read(office,'forms',100+office,300+office,null)->'tables'->'rm_celulas_projeto'->0->>'status'='finalizado'
   and pg_temp.mc_read(office,'gallery',100+office,300+office,null) is not null,
   'project delivery never removes finalized cell records');
  set local role service_role;
  snapshot:=public.rm_mobile_workshop_catalog_v1(pg_temp.mc_id(10+office),pg_temp.mc_id(20+office),
   repeat(office::text,64),pg_temp.mc_context(office),'rm_projetos',null,null,true);
  reset role;
  perform pg_temp.mc_check(exists(select 1 from jsonb_array_elements(snapshot->'rows') item
   where item->>'id'=pg_temp.mc_id(300+office)::text),'scoped legacy catalog keeps delivered projects only through authorized cells');
  begin
   perform rm_private.assert_cell_work_writable_v1(pg_temp.mc_id(300+office),pg_temp.mc_id(100+office),allocation);
   raise exception 'A finalized allocation accepted editing.';
  exception when sqlstate 'PT409' then null;
  end;
  protocol:=gen_random_uuid();
  receipt:=pg_temp.mc_write_status(office,protocol,400+office,'para_execu__o');
  replay:=pg_temp.mc_write_status(office,protocol,400+office,'para_execu__o');
  if office=1 then
   perform pg_temp.mc_check((select bloqueada='sim' from public.rm_celulas_projeto where id=allocation),
    'reopening keeps an independent planning block');
   begin
    perform rm_private.assert_cell_work_writable_v1(pg_temp.mc_id(300+office),pg_temp.mc_id(100+office),allocation);
    raise exception 'Independent planning block was bypassed.';
   exception when sqlstate 'PT409' then null;
   end;
   update public.rm_celulas_projeto set bloqueada='n_o' where id=allocation;
  end if;
  perform rm_private.assert_cell_work_writable_v1(pg_temp.mc_id(300+office),pg_temp.mc_id(100+office),allocation);
  perform pg_temp.mc_check(replay=receipt||'{"idempotent_replay":true}'::jsonb
   and (select status='para_execu__o' and visibilidade and data_fim_real is null
     and status_historico=array['finalizado','para_execu__o']::public.rm_status_cel_proj_enum[] from public.rm_celulas_projeto where id=allocation)
   and (select status_pcp='finalizando_para_faturar' and data_real_de_entrega is not null from public.rm_projetos where id=pg_temp.mc_id(300+office))
   and exists(select 1 from public.rm_registros_formulario where projeto_id=pg_temp.mc_id(300+office) and celula_id=pg_temp.mc_id(100+office) and preenchido),
   'reopening is idempotent, restores visibility and editing, preserves records and delivery history');
 end loop;
end
$statuses$;
select 'PASS: two offices, finalization guard, delivered project consultation, authorized reopening and preserved records' result;
rollback;
