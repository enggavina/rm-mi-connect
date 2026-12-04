-- Compose after the initial seed in mobile_project_cache.sql (up to do $verify$).
\set ON_ERROR_STOP on

insert into public.rm_celulas(id,nome) values(pg_temp.mc_id(104),'Célula histórica'),(pg_temp.mc_id(105),'Célula sem sequência');
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
 values(pg_temp.mc_id(104),pg_temp.mc_id(1)),(pg_temp.mc_id(105),pg_temp.mc_id(1));
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,indice)
 values(pg_temp.mc_id(1450),pg_temp.mc_id(301),pg_temp.mc_id(105),false,null);
update public.rm_celulas_projeto set indice=case when id=pg_temp.mc_id(499) then 1 else 2 end
 where id in(pg_temp.mc_id(401),pg_temp.mc_id(499));

insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,titulo,foto_url,numero,selecao_relatorio,created_at) values
 (pg_temp.mc_id(1481),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(401),'Anterior no tempo','https://example.invalid/1.jpg',6,true,'2026-12-01T13:00:00Z'),
 (pg_temp.mc_id(1482),pg_temp.mc_id(301),null,pg_temp.mc_id(499),'Origem pela alocação','https://example.invalid/2.jpg',5,false,'2026-12-02T13:00:00Z'),
 (pg_temp.mc_id(1483),pg_temp.mc_id(301),pg_temp.mc_id(103),pg_temp.mc_id(499),'Mesmo horário','https://example.invalid/3.jpg',4,true,'2026-12-02T13:00:00Z'),
 (pg_temp.mc_id(1484),pg_temp.mc_id(301),pg_temp.mc_id(104),null,'Fora do roteiro','https://example.invalid/4.jpg',1,true,'2026-12-01T12:00:00Z'),
 (pg_temp.mc_id(1485),pg_temp.mc_id(301),null,null,'Sem origem','https://example.invalid/5.jpg',2,false,'2026-12-03T13:00:00Z'),
 (pg_temp.mc_id(1486),pg_temp.mc_id(301),pg_temp.mc_id(105),pg_temp.mc_id(1450),'Posição indefinida','https://example.invalid/6.jpg',3,false,'2026-12-01T10:00:00Z'),
 (pg_temp.mc_id(1488),pg_temp.mc_id(302),pg_temp.mc_id(102),pg_temp.mc_id(402),'Dado de outra oficina','https://example.invalid/8.jpg',1,true,'2026-12-01T12:00:00Z');

-- A second route on the same cells, with an explicit inverse approval on the first project.
update public.rm_celulas_projeto set indice=1 where id=pg_temp.mc_id(403);
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,indice)
 values(pg_temp.mc_id(1451),pg_temp.mc_id(303),pg_temp.mc_id(103),true,2);
insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_destino_id,celula_projeto_id,status_cel_proj)
 values(pg_temp.mc_id(1490),pg_temp.mc_id(301),pg_temp.mc_id(103),pg_temp.mc_id(101),pg_temp.mc_id(499),'pendente'),
       (pg_temp.mc_id(1491),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(103),pg_temp.mc_id(401),'retornado');
insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,titulo,foto_url,created_at) values
 (pg_temp.mc_id(1492),pg_temp.mc_id(303),pg_temp.mc_id(101),pg_temp.mc_id(403),'Roteiro 2 - primeiro','https://example.invalid/9.jpg','2026-12-02T08:00:00Z'),
 (pg_temp.mc_id(1493),pg_temp.mc_id(303),pg_temp.mc_id(103),pg_temp.mc_id(1451),'Roteiro 2 - segundo','https://example.invalid/10.jpg','2026-12-01T08:00:00Z');

-- Preserve a preexisting import with contradictory origin labels for the QA report.
set local session_replication_role=replica;
insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,titulo,foto_url,created_at)
 values(pg_temp.mc_id(1487),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(499),'Origem conflitante','https://example.invalid/7.jpg','2026-12-03T14:00:00Z');
set local session_replication_role=origin;

do $verify$
declare
 p uuid:=pg_temp.mc_id(301);
 office uuid:=pg_temp.mc_id(1);
 first_cell uuid:=pg_temp.mc_id(103);
 next_cell uuid:=pg_temp.mc_id(101);
 filters jsonb:='{"order":"flow","cells":[],"unknown":false}';
 x jsonb; y jsonb; expected uuid[];
 live_before jsonb; live_after jsonb;
 fingerprint jsonb;
begin
 select jsonb_agg(jsonb_build_array(f.id,f.numero,f.selecao_relatorio,f.updated_at) order by f.id)
 into fingerprint from public.rm_fotos f where f.projeto_id=p;
 x:=rm_private.project_gallery_v1(p,office,1,false,filters);
 perform pg_temp.mc_check((x->>'photoTotal')::int=9 and (x#>>'{photoGallery,selected}')::int=3,'neutral results, counts across filters and project');
 perform pg_temp.mc_check((x#>>'{photoGallery,unknown}')::int=2 and (x#>>'{photoGallery,conflicts}')::int=1,'unlabeled and conflicting legacy origins retained');
 perform pg_temp.mc_check((x#>>'{photos,0,celula_id}')::uuid=first_cell and (x#>>'{photos,0,id}')::uuid=pg_temp.mc_id(1482),
   'allocation origin, route priority over date, and deterministic equal-time ordering');
 perform pg_temp.mc_check((x#>>'{photos,1,id}')::uuid=pg_temp.mc_id(1483),'ties stable by photo ID');
 y:=rm_private.project_gallery_v1(pg_temp.mc_id(303),office,1,false,filters);
 perform pg_temp.mc_check(y#>>'{photos,0,celula_id}'=next_cell::text and x#>>'{photos,0,celula_id}'=first_cell::text,
  'projects using the same cells keep independent sequences despite a reverse rule');
 update public.rm_celulas_projeto set indice=1 where id=pg_temp.mc_id(1451);
 y:=rm_private.project_gallery_v1(pg_temp.mc_id(303),office,1,false,filters);
 perform pg_temp.mc_check((y#>>'{photoGallery,ambiguousPositions}')::int=2 and y#>>'{photos,0,route_position}'='1'
  and y#>>'{photos,1,route_position}'='1','parallel positions keep their original rank and report ambiguity');

 perform pg_temp.mc_check((select count(*)=1 from jsonb_array_elements(x->'photos') item where item->>'origin_group'='historical'),'historical origin grouped');
 perform pg_temp.mc_check((select count(*)=1 from jsonb_array_elements(x->'photos') item where item->>'origin_group'='unpositioned'),'missing rank not invented');
 perform pg_temp.mc_check((select bool_and(item->'foto_url'='null'::jsonb) from jsonb_array_elements(x->'photos') item),'scoped snapshots do not expose original URLs');

 y:=rm_private.project_gallery_v1(p,office,1,false,filters||jsonb_build_object('cells',array[next_cell]));
 perform pg_temp.mc_check((y->>'photoTotal')::int=1 and (y#>>'{photos,0,id}')::uuid=pg_temp.mc_id(1481),'filter by a single cell');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||jsonb_build_object('cells',array[next_cell,first_cell]));
 perform pg_temp.mc_check((y->>'photoTotal')::int=5 and (y#>>'{photos,0,celula_id}')::uuid=first_cell,'OR across cells, independent of selection order');
 y:=rm_private.project_gallery_v1(p,office,1,true,filters||jsonb_build_object('cells',array[next_cell,first_cell]));
 perform pg_temp.mc_check((y->>'photoTotal')::int=2 and (y#>>'{photoGallery,selected}')::int=3,'selection filter combines, including hidden selections in the count');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"unknown":true}');
 perform pg_temp.mc_check((y->>'photoTotal')::int=2 and y#>>'{photos,0,origin_group}'='unknown','unidentified-only filter');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"order":"reverse"}');
 perform pg_temp.mc_check((y#>>'{photos,0,celula_id}')::uuid=next_cell and y#>>'{photos,8,origin_group}'='unknown','reverse route keeps historical and unknown last');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"order":"newest"}');
 perform pg_temp.mc_check((y#>>'{photos,8,id}')::uuid=pg_temp.mc_id(1486),'descending date independent of route');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"order":"oldest"}');
 perform pg_temp.mc_check((y#>>'{photos,0,id}')::uuid=pg_temp.mc_id(1486),'ascending date independent of route');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"order":"sequence"}');
 perform pg_temp.mc_check((y#>>'{photos,0,id}')::uuid=pg_temp.mc_id(1484),'original photo sequence is still selectable');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||'{"order":"selected"}');
 perform pg_temp.mc_check((y#>>'{photos,0,id}')::uuid=pg_temp.mc_id(1484) and y#>>'{photos,2,selecao_relatorio}'='true','selected photos first preserve numbering');
 perform pg_temp.mc_check(rm_private.project_gallery_v1(p,pg_temp.mc_id(2),1,false,filters) is null,'cross-workshop project denied');
 y:=rm_private.project_gallery_v1(p,office,1,false,filters||jsonb_build_object('cells',array[pg_temp.mc_id(102)]));
 perform pg_temp.mc_check((y->>'photoTotal')::int=0,'foreign filter leaks no records or labels');
 perform pg_temp.mc_check(fingerprint=(select jsonb_agg(jsonb_build_array(f.id,f.numero,f.selecao_relatorio,f.updated_at) order by f.id)
  from public.rm_fotos f where f.projeto_id=p),'filtering and sorting leave report flags, numbers and timestamps unchanged');

 live_before:=rm_private.workshop_project_live_v1(jsonb_build_object('id',p,'tab','fotos','planning',false,'selected_only',false),office);
 update public.rm_celulas_projeto set indice=case when id=pg_temp.mc_id(499) then 2 else 1 end
  where id in(pg_temp.mc_id(401),pg_temp.mc_id(499));
 live_after:=rm_private.workshop_project_live_v1(jsonb_build_object('id',p,'tab','fotos','planning',false,'selected_only',false),office);
 y:=rm_private.project_gallery_v1(p,office,1,false,filters);
 perform pg_temp.mc_check(live_before is distinct from live_after and (y#>>'{photos,0,celula_id}')::uuid=next_cell,
   'valid route changes update the photo snapshot without planning privileges');
 y:=rm_private.workshop_project_detail_v1(jsonb_build_object('id',p,'planning',false,'forms',false,'photos',true,'history',false,
  'documents',false,'equipment',false,'dossier',false,'edit',false,'selected_only',true,'selected_first',false,'photo_page',1,'gallery',filters),office);
 perform pg_temp.mc_check((y#>>'{photoGallery,selected}')::int=3 and (y->>'photoTotal')::int=3,'normal project detail exposes the gallery with photo capability');
 y:=rm_private.workshop_project_detail_v1(jsonb_build_object('id',p,'planning',false,'forms',false,'photos',false,'history',false,
  'documents',false,'equipment',false,'dossier',false,'edit',false,'selected_only',false,'selected_first',false,'photo_page',1,'gallery',filters),office);
 perform pg_temp.mc_check(not y?'photoGallery' and (y->>'photoTotal')::int=0,'project-only access does not expose gallery counts');
end
$verify$;

insert into public.rm_fotos(id,projeto_id,celula_id,celula_projeto_id,titulo,foto_url,created_at)
 select gen_random_uuid(),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(401),'Photo '||n,'https://example.invalid/large.jpg',
   '2026-12-04T13:00:00Z'::timestamptz + n*interval '1 second' from generate_series(1,5000)n;
do $scale$
declare
 filters jsonb:=jsonb_build_object('order','flow','cells',array[pg_temp.mc_id(101)],'unknown',false);
 t timestamptz:=clock_timestamp();
 first jsonb; next jsonb;
begin
 first:=rm_private.project_gallery_v1(pg_temp.mc_id(301),pg_temp.mc_id(1),1,false,filters);
 next:=rm_private.project_gallery_v1(pg_temp.mc_id(301),pg_temp.mc_id(1),2,false,filters);
 perform pg_temp.mc_check(jsonb_array_length(first->'photos')=24 and jsonb_array_length(next->'photos')=24
  and (next->>'photoTotal')::int=5001 and (next#>>'{photos,0,group_total}')::int=5001,'limited page and group counts across pages');
 perform pg_temp.mc_check(not exists(select 1 from jsonb_array_elements(first->'photos') a join jsonb_array_elements(next->'photos') b
  on a->>'id'=b->>'id'),'offset pagination has no duplicate photos');
 raise notice 'Two paginated gallery reads across 5,009 photos took % ms',round(extract(epoch from clock_timestamp()-t)*1000);
end
$scale$;

insert into auth.users(id) values(pg_temp.mc_id(1494));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.mc_id(1495),pg_temp.mc_id(1494),'Administrador QA','administrador');
update rm_private.sso_settings set require_sso=false;
select set_config('request.jwt.claim.sub',pg_temp.mc_id(1494)::text,true);
select set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1"}',true);
select pg_temp.mc_check(not has_function_privilege('anon','public.rm_web_legacy_project_gallery_v1(uuid,integer,boolean,jsonb)','execute'),
 'anonymous login cannot execute gallery RPC');
set local role authenticated;
select pg_temp.mc_check((public.rm_web_legacy_project_gallery_v1(pg_temp.mc_id(301),1,false,
 '{"order":"oldest","cells":[],"unknown":true}') ->> 'photoTotal')::int=2,'legacy authenticated gallery uses original RLS and filters');
reset role;

select 'PASS: gallery filters, effective route, historical origins, report selection, scope and pagination' as result;
rollback;
