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

A prévia foi publicada no commit `751216d14697e18601eda17ab721c928e3a729e4`, Railway `c57d73ef-4bb9-4402-a714-8302dcfec09e` com estado `SUCCESS`, e migração Supabase 140 com SHA-256 `9dd0cce27d1fb33601f530ad3e4709e61dd1e6de7997c390de092dbef45f1359`. A contagem de registros operacionais foi preservada, a saúde respondeu HTTP 200 e a API de prévia recusou acesso anônimo com HTTP 401. [Projetos no EM Web](https://em-web-production.up.railway.app/projetos) · [CI web e mobile](https://github.com/enggavina/rm-mi-connect/actions/runs/46368334260)

## Emissão e histórico

A migração 141 instala a fila da oficina. As emissões ficam habilitadas por `EM_PROJECT_REPORT_JOBS_ENABLED`. A requisição idempotente congela a versão do modelo, os identificadores das fontes e os valores usados. O processador do portal retoma reservas expiradas e só registra o documento depois de confirmar o objeto privado em `rm-documentos/web-reports/` pelo tamanho e SHA-256. Antes de processar, publicar ou assinar um download, o EM verifica a sessão, a oficina e as capacidades aplicáveis às fontes. Uma nova emissão registra outra revisão e preserva o PDF já publicado.

O teste integrado no ambiente isolado emitiu laudo, anexo fotográfico e comparativo na mesma OS, repetiu os pedidos com a mesma chave, verificou os três PDFs e o histórico e recusou o download por outra OS e por outra oficina. A falha simulada entre upload e finalização foi recuperada usando o mesmo arquivo. O teste SQL também expirou uma reserva antes da finalização e confirmou que a nova execução criou apenas um documento. O Poppler renderizou os três resultados e confirmou duas imagens distintas com orientações diferentes nos documentos fotográficos. A suíte web passou com 738 testes.

A publicação da emissão usa o commit `e20f9f67fdf6b5a7c5e054c7f481ee96411b72d1`, Railway `0cce7718-6270-49da-a8ca-a9f5a667bde2` com estado `SUCCESS`, e migração Supabase 141 com SHA-256 `a45a7c1c067bff648d7000c94f81ece1ed016e29558f2f5f15011b3404c8e340`. As rotas de conferência, fila e PDF recusaram acesso anônimo em produção. A emissão com dados reais ainda integra a homologação autenticada do fluxo completo. [Projetos no EM Web](https://em-web-production.up.railway.app/projetos) · [CI web e mobile](https://github.com/enggavina/rm-mi-connect/actions/runs/46370609520)

## Dossiê final da OS

As migrações 142 e 143 habilitam seleção de fontes com oficina, OS, versão e permissão conferidas. A variável `EM_PROJECT_DOSSIERS_ENABLED` libera a composição no portal. A fila existente congela a ordem, os identificadores, o SHA-256 de cada arquivo e os dados de capa. PDF, PNG e JPEG são fontes aceitas. A composição reproduz as páginas dos PDFs originais, acrescenta uma página para cada foto escolhida e calcula o índice após contar as páginas de cada fonte e do próprio índice. O histórico mantém revisões independentes do dossiê.

O teste no navegador isolado bloqueou mídia pendente, ordenou cinco componentes e gerou um PDF de sete páginas. O Poppler confirmou capa, índice e início de cada seção nas páginas 3 a 7. Uma falha simulada após o upload foi recuperada com o mesmo objeto. A API recusou downloads de outra oficina e a inclusão de uma foto de outra OS. O teste de composição com 17 entradas verificou um índice de duas páginas e preservação das dimensões das páginas originais. PostgreSQL verificou retomada com nova reserva e finalização idempotente, a suíte web passou com 740 testes e o TypeScript aprovou.

O fluxo integrado no navegador isolado criou um modelo visual em branco, vinculou a OS, uma pergunta versionada e foto por etapa, configurou uma condição, salvou, reabriu, publicou e atribuiu a primeira versão. O relatório emitido por esse modelo entrou em um dossiê baixado pelo navegador. O SHA-256 do arquivo baixado coincidiu com o histórico.

A publicação das migrações 142 e 143 preservou as contagens de projetos, respostas, fotos, anexos, documentos e emissões. A implantação Railway `9bb8a854-9e76-4f93-abf3-d75393d09a98` ficou em `SUCCESS`. O teste com login Microsoft abriu Projetos e identificou uma divergência de ambiente nas novas consultas. O catálogo, a aba da OS e o processador agora usam a credencial server-side `EM_SSO_BRIDGE_SERVICE_ROLE_KEY` já presente no Railway. O teste de regressão executa uma RPC com a variável genérica ausente e recusa apontar para outro Supabase.

## Aceite da entrega de quatro marcos

Em 30/11/2026, a versão `57635e9b143c4425f10ba451a9216efe19de3601` ficou disponível no Railway na implantação `1d829c66-8963-410f-9e93-4b97c2b6c260` em `SUCCESS`. O Supabase `oficina-em-mi-off` registrou as migrações 139 a 143. Após a correção de credenciais, foram verificados no Chrome autenticado pelo Microsoft SSO o catálogo, o formulário para criar um modelo e a aba Relatórios de uma OS, incluindo histórico e seleção de documentos e fotos para o dossiê. A OS consultada ainda não tinha modelo atribuído ao tipo de equipamento. A API de relatórios, histórico, dossiê e PDF recusou requisições anônimas, e a saúde do portal respondeu HTTP 200. [Modelos de relatório](https://em-web-production.up.railway.app/modelos-relatorio) · [Projetos no EM Web](https://em-web-production.up.railway.app/projetos)

O fluxo de criação sem código, emissão e download foi validado de ponta a ponta com usuário autorizado no ambiente isolado. O download da revisão 2 continha o relatório do modelo recém-publicado e correspondeu ao SHA-256 do histórico. O ensaio repetido com a configuração de servidor do Railway passou com 741 testes web. Os dados fictícios foram usados no ambiente isolado. [CI web e Android da versão publicada](https://github.com/enggavina/rm-mi-connect/actions/runs/46374616969)
