-- Read-only inventory. Only an exact manifest entry is a confirmed demonstration.
begin read only;
with manifest(id,number,reason) as (values
 ('06c27ff7-ba05-4945-8f90-ae66dbab388f'::uuid,'DEMO-EM-001','Manifesto original de demonstração de 16/11/2026'),
 ('686a08d0-8872-4193-8672-c4ec144649ee'::uuid,'DEMO-EM-002','Manifesto original de demonstração de 16/11/2026'),
 ('98d08a89-21b0-40bb-bdb5-2d1ce3eddced'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('7e939136-dfa5-4975-89f5-b32a6f9ad89d'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('022d593c-5c39-4a11-aaa3-9cbce7bc819a'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('3e6dd813-f531-4a8f-b11a-4e324cae5c14'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('aa163480-c273-4279-bd2b-a6047b89e885'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('8fcff908-cd19-4ddc-bf5e-696016081540'::uuid,null,'Escopo de limpeza do piloto QA-EM-261128-A200F2'),
 ('964d3434-ae8b-4b61-afb5-21f9309bebc1'::uuid,'QA-EM-261129-76D576-BMA','Manifesto do ensaio Android de 29/11/2026, oficina BMA'),
 ('be2cdba8-7181-4122-9e98-c03cbe52fd41'::uuid,'QA-EM-261129-76D576-BRJ','Manifesto do ensaio Android de 29/11/2026, oficina BRJ')
), candidates as (
 select p.*,case when m.id=p.id and m.number is not distinct from p.numero then 'confirmado' else 'validar_proveniencia' end as classification,
        case when m.id=p.id and m.number is not distinct from p.numero then m.reason else 'Marcação textual. A origem precisa de validação.' end as reason
 from public.rm_projetos p left join manifest m on m.id=p.id
 where m.id is not null or concat_ws(' ',p.numero,p.nome,p.descricao_equipamento)
   ~* '(^|[^[:alnum:]])(demo|demonstração|demonstracao|teste|qa|homologação|homologacao)([^[:alnum:]]|$)'
), inventory as (
 select p.id,p.numero,p.nome,p.created_at,p.status,p.status_pcp,p.classification,p.reason,
   coalesce(e.descricao,p.descricao_equipamento) as equipamento,coalesce(c.nome,p.cliente_nome_exportacao) as cliente,
   jsonb_build_object(
   'equipamentos',(select count(*) from public.rm_equipamentos x where x.projeto_id=p.id),
   'alocacoes',(select count(*) from public.rm_celulas_projeto x where x.projeto_id=p.id),
   'formularios',(select count(*) from public.rm_registros_formulario x where x.projeto_id=p.id),
   'respostas',(select count(*) from public.rm_respostas x join public.rm_registros_formulario r on r.id=x.registro_formulario_id where r.projeto_id=p.id),
   'fotos',(select count(*) from public.rm_fotos x where x.projeto_id=p.id),
   'aprovacoes_etapa',(select count(*) from public.rm_aprovacoes_etapas x where x.projeto_id=p.id),
   'historico_aprovacao',(select count(*) from public.rm_logs_aprovacao x where x.projeto_id=p.id),
   'comentarios',(select count(*) from public.rm_comentarios x where x.projeto_id=p.id),
   'documentos',(select count(*) from public.rm_documentos x where x.projeto_id=p.id),
   'docs',(select count(*) from public.rm_docs x where x.projeto_id=p.id),
   'ordens_servico',(select count(*) from public.rm_ordens_servico x where x.projeto_id=p.id or (x.projeto_id is null and x.equipamento_id=e.id)),
   'propostas',(select count(*) from public.rm_propostas_controle x where x.projeto_id=p.id or (x.projeto_id is null and x.equipamento_id=e.id)),
   'roteiros',(select count(*) from rm_private.project_route_instances x where x.projeto_id=p.id),
   'alteracoes_do_equipamento_por_formulario',(select count(*) from rm_private.form_equipment_events x where x.projeto_id=p.id)
   ) as vinculados
 from candidates p left join public.rm_clientes c on c.id=p.cliente_id
 left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
)
select jsonb_build_object(
 'confirmados',(select count(*) from inventory where classification='confirmado'),
 'duvidosos',(select count(*) from inventory where classification='validar_proveniencia'),
 'projetos',coalesce((select jsonb_agg(to_jsonb(item) order by classification,created_at,id) from inventory item),'[]'::jsonb)
) as inventario;
rollback;
