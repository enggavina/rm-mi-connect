# Relatórios PDF do EM

O módulo usa o editor visual por blocos do EM e o pdfme no Node. As regras de visibilidade, os vínculos de origem e a configuração de cada oficina pertencem ao EM. As rotas antigas `/api/reports/generate-pdf` e `/api/reports/compile-s3` continuam reservadas.

O catálogo em `/modelos-relatorio` usa a migração `139_rm_workshop_report_templates.sql` e a variável `EM_REPORTS_ENABLED=true`. O portal exige sessão Microsoft com `em.portal.read` e `em.form_templates.manage`, perfil administrador do EM e contexto recente da oficina vindo do Acessos. O banco confere o contexto, a autoria e o escopo das fontes. Rascunhos usam revisão otimista, versões publicadas ficam imutáveis e a atribuição adota uma versão de cada modelo por tipo de equipamento.

Os testes usam o banco de dados local e o modo de demonstração do portal. O catálogo de produção começa vazio por oficina. Selecionar um layout inicial usa campos e legendas do modelo, sem inserir os dados sintéticos da prova. [Ensaio local](../../../../docs/discovery_relatorios_pdf_editor.md)
