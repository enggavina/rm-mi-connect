# Relatórios PDF do EM

O módulo usa o editor visual por blocos do EM e o pdfme no Node. As regras de visibilidade, os vínculos de origem e a configuração de cada oficina pertencem ao EM. As rotas antigas `/api/reports/generate-pdf` e `/api/reports/compile-s3` continuam reservadas.

O catálogo em `/modelos-relatorio` usa a migração `139_rm_workshop_report_templates.sql` e a variável `EM_REPORTS_ENABLED=true`. O portal exige sessão Microsoft com `em.portal.read` e `em.form_templates.manage`, perfil administrador do EM e contexto recente da oficina vindo do Acessos. O banco confere o contexto, a autoria e o escopo das fontes. Rascunhos usam revisão otimista, versões publicadas ficam imutáveis e a atribuição adota uma versão de cada modelo por tipo de equipamento.

Os testes usam o banco de dados local e o modo de demonstração do portal. O catálogo de produção começa vazio por oficina. Selecionar um layout inicial usa campos e legendas do modelo, sem inserir os dados sintéticos da prova. [Ensaio local](../../../../docs/discovery_relatorios_pdf_editor.md)

## Publicação de REL-01 e REL-02

O commit `bd4539b478ccab58e30ffacb0d6424b38ab94d3b` foi publicado em 30/11/2026 na implantação Railway `697f3c65-4746-46b2-bfb8-80edfac2b41f`, com estado `SUCCESS`. A migração 139 no Supabase `oficina-em-mi-off` tem SHA-256 `e26d737886e58000f2f2f1f667875895dca610b010df3abc77738f952c493798`. O ensaio revertido e a aplicação preservaram as contagens de projetos, formulários, fotos e anexos. [Modelos de relatório em produção](https://em-web-production.up.railway.app/modelos-relatorio) · [CI web e mobile](https://github.com/enggavina/rm-mi-connect/actions/runs/46364496811)

O roteiro local com navegador e PostgreSQL cobriu criação a partir de uma página em branco, vínculo a campo de OS, pergunta de uma versão específica e foto por etapa, condição de visibilidade, reabertura, prévia em PDF, publicação, duplicação e dois modelos atribuídos ao mesmo tipo. A consulta de outra oficina foi recusada. A conferência pública do Railway confirmou oito respostas esperadas, incluindo proteção por sessão e modo de demonstração desabilitado. A homologação autenticada em produção do fluxo completo depende da emissão na OS e da composição do dossiê.

## Conferência e prévia da OS

A migração 140 habilita a consulta das fontes da OS pelo portal com SSO, contexto recente da oficina e permissões de projeto, documentos e fontes. A aba é controlada por `EM_PROJECT_REPORTS_ENABLED`. O modelo é a versão atribuída ao tipo do equipamento. Respostas vêm do registro aprovado do formulário exato e a conferência sinaliza um envio mais recente quando existe. Fotos são conferidas pelo projeto, versão do registro e origem dos bytes. A prévia identifica dados obrigatórios pendentes, incorpora a marca PRÉVIA e devolve conflito se a conferência já ficou desatualizada.

O roteiro local navegou na aba Relatórios, checou o aviso de nova resposta e a ausência de foto, recebeu o PDF e confirmou as recusas para sessão ausente, origem de requisição externa e outra oficina. O ensaio SQL também recusou mídia com URL reaproveitada de outra OS e referências com versão desatualizada. A suíte de renderização verificou vinte fotos distintas, retrato e paisagem, paginação e comparativo com par faltante.
