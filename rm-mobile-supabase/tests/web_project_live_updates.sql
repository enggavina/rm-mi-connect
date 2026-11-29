\set ON_ERROR_STOP on
begin;

create function pg_temp.live_id(n integer) returns uuid language sql immutable as $$
 select ('97000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.live_check(ok boolean,description text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAIL: %',description;end if;
end$$;
create function pg_temp.live_context(office integer) returns jsonb language sql as $$
 select jsonb_build_object('version',2,'application','em','channel','web','authority','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
  'workshop',jsonb_build_object('id',pg_temp.live_id(office),'code',case office when 1 then 'BMA' else 'BRJ' end,
   'name','Local workshop','active',true,'revision',1,'updated_at',stamp),
  'principals',jsonb_build_array(jsonb_build_object('kind','corporate','issuer','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
   'subject',pg_temp.live_id(14),'revision',1)), 'issued_at',stamp,'expires_at',stamp+interval '5 minutes')
 from (select clock_timestamp() stamp) times
$$;
create function pg_temp.live_read(resource text,args jsonb,office integer) returns jsonb language plpgsql as $$
declare request_id uuid:=gen_random_uuid(); response jsonb;
begin
 perform public.rm_sso_workshop_read_permit_v1(repeat('7',64),request_id,resource,args,pg_temp.live_context(office));
 set local role authenticated;
 response:=public.rm_web_workshop_read_v1(request_id,resource,args);
 reset role;
 perform pg_temp.live_check(response->>'request_id'=request_id::text and response->>'workshop_id'=pg_temp.live_id(office)::text
  and response->>'resource'=resource,'poll uses the exact read permit');
 return response->'data';
exception when others then reset role;raise;
end$$;
create function pg_temp.live_version(project integer,office integer,tab text,selected boolean default false) returns jsonb language sql as $$
 select pg_temp.live_read('project_live',jsonb_build_object('id',pg_temp.live_id(project),'tab',tab,'planning',true,'selected_only',selected),office)
$$;

select rm_private.workshop_adopt_bma_roots_v1((select jsonb_agg(jsonb_build_object('id',pg_temp.live_id(n),'code',code))
 from (values(1,'BMA'),(2,'BRJ'),(3,'BBH')) offices(n,code)),
 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
 (select count(*) from public.rm_projetos),(select count(*) from public.rm_celulas));
insert into auth.users(id) values(pg_temp.live_id(11));
insert into auth.sessions(id,user_id) values(pg_temp.live_id(12),pg_temp.live_id(11));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.live_id(13),pg_temp.live_id(11),'Local manager','administrador');
insert into rm_private.sso_identity_bindings(id,issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at) values
 (pg_temp.live_id(15),'https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',pg_temp.live_id(14),pg_temp.live_id(13),pg_temp.live_id(11),true,pg_temp.live_id(13),clock_timestamp());
select public.rm_sso_session_put_v1(repeat('7',64),pg_temp.live_id(15),pg_temp.live_id(12),'local-project-live-session',clock_timestamp()+interval '30 minutes');
select set_config('request.jwt.claim.sub',pg_temp.live_id(11)::text,true);
select set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.live_id(12),'aal','aal1')::text,true);
insert into public.rm_projetos(id,numero,nome) select pg_temp.live_id(100+n),'LOCAL-SAME-OS','Local fixture '||n from generate_series(1,2)n;
insert into rm_private.workshop_project_ownership(id,workshop_id) select pg_temp.live_id(100+n),pg_temp.live_id(n) from generate_series(1,2)n;
insert into public.rm_celulas(id,nome) select pg_temp.live_id(200+n),'Local cell '||n from generate_series(1,2)n;
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id) select pg_temp.live_id(200+n),pg_temp.live_id(n) from generate_series(1,2)n;
insert into public.rm_forms(id,titulo) select pg_temp.live_id(300+n),'Legacy local form '||n from generate_series(1,2)n;
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id) select 'form_model',pg_temp.live_id(300+n),pg_temp.live_id(n) from generate_series(1,2)n;
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,status,visibilidade)
 select pg_temp.live_id(400+n),pg_temp.live_id(100+n),pg_temp.live_id(200+n),'para_execu__o',true from generate_series(1,2)n;
insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id) values(pg_temp.live_id(501),pg_temp.live_id(101),pg_temp.live_id(201),pg_temp.live_id(301));
insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,categoria_foto,selecao_relatorio) values
 (pg_temp.live_id(601),pg_temp.live_id(101),pg_temp.live_id(201),pg_temp.live_id(401),'obrigat_ria',false);

do $checks$
declare
 forms_before jsonb:=pg_temp.live_version(101,1,'formularios');
 comments_before jsonb:=pg_temp.live_version(101,1,'comentarios');
 photos_before jsonb:=pg_temp.live_version(101,1,'fotos');
 selected_before jsonb:=pg_temp.live_version(101,1,'fotos',true);
 planning_before jsonb:=pg_temp.live_version(101,1,'planejamento');
 root_before jsonb:=pg_temp.live_version(101,1,'informacoes');
 foreign_before jsonb:=pg_temp.live_version(102,2,'formularios');
 detail_args jsonb:=jsonb_build_object('id',pg_temp.live_id(101),'planning',true,'forms',true,'photos',false,'history',false,
  'documents',false,'equipment',false,'dossier',false,'edit',false,'selected_only',false,'selected_first',false,'photo_page',1);
begin
 perform pg_temp.live_check(forms_before#>>'{}' ~ '^[a-f0-9]{64}$','returns an opaque fingerprint');
 perform pg_temp.live_check(pg_temp.live_read('project_detail',detail_args||'{"live_tab":"formularios"}',1)->'liveVersion'=forms_before,
  'initial server snapshot and later polls use the exact same version');
 perform pg_temp.live_check(not pg_temp.live_read('project_detail',detail_args,1)?'liveVersion','unrelated callers keep their contract');
 perform pg_temp.live_check(pg_temp.live_version(101,2,'formularios')='null'::jsonb
  and pg_temp.live_version(102,1,'fotos')='null'::jsonb,'foreign IDs cannot produce a marker');
 perform pg_temp.live_check(not has_function_privilege('authenticated','rm_private.workshop_project_live_v1(jsonb,uuid)','EXECUTE')
  and not has_function_privilege('service_role','rm_private.workshop_project_live_v1(jsonb,uuid)','EXECUTE'),'private helper cannot bypass the reader');
 begin
  perform pg_temp.live_read('project_detail',detail_args||'{"live_tab":"fotos"}',1);
  raise exception 'FAIL: project detail exposed the marker for a section absent from the permit';
 exception when sqlstate '22023' then null;
 end;

 update public.rm_registros_formulario set descricao='Edit to a record predating the release' where id=pg_temp.live_id(501);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'formularios')<>forms_before and pg_temp.live_version(102,2,'formularios')=foreign_before,
  'scoped form revisions are visible and independent');
 perform pg_temp.live_check(pg_temp.live_version(101,1,'comentarios')=comments_before,'form change cannot refresh the comments tab');
 insert into public.rm_comentarios(id,projeto_id,celula_id,evento) values(pg_temp.live_id(701),pg_temp.live_id(101),pg_temp.live_id(201),'Local comment');
 perform pg_temp.live_check(pg_temp.live_version(101,1,'comentarios')<>comments_before,'new comments advance the authorized marker');
 comments_before:=pg_temp.live_version(101,1,'comentarios');
 update public.rm_comentarios set evento='Updated local comment' where id=pg_temp.live_id(701);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'comentarios')<>comments_before,'comment edits advance the marker');

 update public.rm_fotos set foto_url='https://fixture.invalid/photo.jpg' where id=pg_temp.live_id(601);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'fotos')<>photos_before and pg_temp.live_version(101,1,'fotos',true)=selected_before,
  'pending slot advances only the matching gallery once a file is linked');
 update public.rm_fotos set selecao_relatorio=true where id=pg_temp.live_id(601);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'fotos',true)<>selected_before,'selected gallery advances when a photo becomes visible');
 update public.rm_fotos set selecao_relatorio=false where id=pg_temp.live_id(601);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'fotos',true)=selected_before,'photos outside the selection do not change the selected marker');
 photos_before:=pg_temp.live_version(101,1,'fotos');
 insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,categoria_foto,foto_url,lixeira) values
  (pg_temp.live_id(602),pg_temp.live_id(101),pg_temp.live_id(201),pg_temp.live_id(401),'complementar','https://fixture.invalid/deleted.jpg',true);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'fotos')=photos_before,'trash is ignored by the gallery marker');

 update public.rm_celulas_projeto set status='em_dia' where id=pg_temp.live_id(401);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'planejamento')<>planning_before and pg_temp.live_version(101,1,'informacoes')=root_before,
  'the status view updates while the unchanged summary remains still');
 update public.rm_projetos set status_pcp='executando' where id=pg_temp.live_id(101);
 perform pg_temp.live_check(pg_temp.live_version(101,1,'informacoes')<>root_before,'a project PCP status change updates the summary');
end
$checks$;

select 'PASS: project live tokens match the initial view and update only accessible project sections' as result;
rollback;
