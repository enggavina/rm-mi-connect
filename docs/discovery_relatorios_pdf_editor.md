# Prova inicial do gerador de relatórios PDF

O objetivo é oferecer no portal EM um editor visual sem código, modelos versionados atribuíveis a tipos de equipamento e geração de PDF usando os dados autorizados do projeto. Os modelos de relatório são distintos dos modelos de formulário. Os documentos emitidos precisam preservar a versão do modelo, os dados utilizados, a autoria e o resultado em armazenamento privado.

## Ensaio isolado

Em 05/11/2026, uma instalação npm normal em diretório temporário utilizou pdfme 6.2.8 com dados sintéticos. A geração produziu seis páginas A4 contendo 40 linhas identificadas e imagens; `pdfinfo`, `pdfimages` e `pdftotext` confirmaram as páginas, imagens e identificadores. A mesma imagem pequena foi repetida: o resultado não demonstra desempenho com fotos reais.

O teste de integração do Designer no Next.js não foi concluído. A instalação colocou React 19.1.10 no projeto de teste e React 19.3.1 aninhado em `@pdfme/ui`: montagem, hidratação e comportamento visual precisam ser verificados antes de acrescentar qualquer dependência ao portal.

O pdfme documenta a paginação dinâmica para uma página base em branco. Cabeçalhos/rodapés repetidos requerem configuração específica, e imagens de tabela precisam ser validadas antes da geração. Usar as mesmas fontes locais no editor e no worker; imagens inacessíveis não podem ser omitidas silenciosamente. Fontes: [tabelas](https://pdfme.com/docs/tables), [cabeçalhos e rodapés](https://pdfme.com/docs/headers-and-footers) e [fontes](https://pdfme.com/docs/custom-fonts).

## Integração ao EM Web

Em 30/11/2026, o `@pdfme/ui` 6.2.8 foi testado dentro do Next.js 15.5.28. A compilação para o navegador falhou no caminho `@pdfme/ui → @pdfme/converter → clawpdf`, que chegou a `node:fs/promises`. O EM usa seu editor visual por blocos e o pdfme 6.2.8 para gerar PDFs no Node. As versões do React, React DOM e Next.js do portal foram preservadas. [Licença MIT do pdfme](https://github.com/pdfme/pdfme/blob/main/LICENSE.md)

O teste Chromium pelo portal local editou e arrastou um bloco, salvou o rascunho, recarregou a página e confirmou a edição no PDF. Foram gerados laudo de peritagem, anexo fotográfico e comparativo antes e depois. O teste também recusou uma sessão anônima, um perfil sem autorização e uma origem de requisição externa. Não houve chamadas do navegador a serviços externos durante o roteiro.

No backend, 40 medições ocuparam três páginas de tabela com cabeçalho repetido mais uma página de conclusão. A galeria gerou seis páginas com 21 imagens distintas, em formato retrato e paisagem. O cenário aprovado retirou o parecer e recolheu seu espaço. O comparativo indicou uma foto pendente. A prova usou apenas os dados sintéticos dos exemplos.

Os layouts reutilizáveis ficam em `desktop/src/server/reports/starter-templates.ts`. O script `desktop/tests/report-lab-samples.ts` lê os exemplos do legado na pasta fornecida e popula as versões de teste em um diretório local. O modo de demonstração exige um servidor Next em desenvolvimento, `EM_REPORTS_LAB=true` e `EM_REPORT_LAB_SAMPLES_DIR` apontando para esse diretório. [Contrato do módulo](../desktop/src/server/reports/README.md)
