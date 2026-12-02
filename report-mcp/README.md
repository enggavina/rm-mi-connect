# MCP de Relatórios do EM

O MCP usa a sessão Microsoft do portal e consulta a oficina e as permissões atuais do usuário. No Windows, instale Python 3.12, Microsoft Word para desktop e o cliente escolhido. Abra o Word pelo menos uma vez com sua conta Windows para concluir a configuração inicial.

```powershell
.\report-mcp\install.ps1 -Client Codex
codex mcp get em_relatorios
.\report-mcp\install.ps1 -Client ClaudeCode
claude mcp get em_relatorios
```

Use `-Client Codex,ClaudeCode` para registrar ambos pelo PowerShell. `-Templates` e `-Output` permitem escolher pastas. Os padrões são `%LOCALAPPDATA%\EM\Relatorios\Modelos` e `%LOCALAPPDATA%\EM\Relatorios\Saida`. Reinicie a sessão após instalar. Se a inicialização local exceder o tempo padrão do Codex, configure `startup_timeout_sec = 150` em `[mcp_servers.em_relatorios]`. Para exportações grandes, use `tool_timeout_sec = 250` no Codex ou `MCP_TOOL_TIMEOUT=250000` no ambiente que inicia o Claude Code.

## Gerar e enviar

1. Peça para conectar ao EM. A autorização fica disponível por 15 minutos enquanto o MCP estiver aberto. Se precisar entrar no EM, faça o login Microsoft, volte à página de conexão e atualize antes de autorizar.
2. Peça para listar os modelos Word da OS. Escolha o modelo e a versão. Use `listar_envios_para_relatorio` para localizar o UUID de uma ocorrência preenchida no EM. Quando indicada, essa ocorrência fornece as respostas da célula e versão vinculadas. A cópia local é conferida por SHA-256. Se ela estiver ausente ou divergir, o MCP baixa a revisão privada e a guarda com o nome do hash.
3. Peça para gerar o relatório. O MCP valida as fontes e grava o Word editável e o PDF na pasta de saída. Confira tabelas, valores, unidades, fontes, imagens e paginação. Em caso de pendência, corrija a fonte oficial ou o mapeamento e gere novamente.
4. Peça o envio explicitamente, indicando o identificador da geração. Uma retentativa com esse identificador devolve a revisão registrada. Para reemitir, faça nova geração e solicite o envio da nova revisão. A Engenharia pode revisar o PDF e registrar o aceite daquela revisão na aba Relatórios da OS. O histórico e o dossiê usam os mesmos documentos privados do portal.

Antes de gerar, peça “Confira quais relatórios Word posso gerar para a OS 2026-06-16987”. A ferramenta `conferir_emissao_os` usa a mesma validação da geração, indica a versão Word e mostra quais fontes ou campos ainda precisam de revisão. Informe `ocorrencia` para conferir um envio específico. A ferramenta devolve até três modelos por página e indica `proxima_pagina` quando houver mais.

## Emitir um modelo PDF do EM

Use `conferir_relatorio_em` para consultar as fontes e `emitir_relatorio_em` para enviar um PDF ao projeto após solicitação explícita. O EM usa a fila e o armazenamento privados do portal. A retentativa com a mesma edição e as mesmas fontes devolve a revisão existente. Use `baixar_pdf` para salvar a revisão localmente.

O MCP pode usar ocorrências preenchidas em qualquer estado de revisão. Cada formulário usa a ocorrência indicada ou a mais recente da célula e versão mapeadas. Na BMA, quando o EM ainda está sem envio preenchido para o vínculo publicado, o backend pode consultar a ocorrência equivalente no Bubble Live. A consulta exige correspondência exata de OS, célula, versão e referências das respostas. A validação dos campos obrigatórios, unidades, condições e cálculos continua antes da emissão. O aceite técnico é registrado pela Engenharia na revisão emitida.

Para um modelo de galeria com seleção obrigatória na BMA, uma OS com zero registros de galeria no EM pode usar a seleção original da OS no Bubble Live. A conferência inclui a lixeira do EM para respeitar exclusões registradas. O backend valida a oficina e a OS, consulta somente as fotos selecionadas e guarda seus identificadores e hashes no comprovante. Uma foto faltante ou ilegível bloqueia a emissão. A consulta ao legado desta etapa cobre galerias integrais de fotos selecionadas.

## Cadastrar, revisar e publicar

1. Use `listar_modelos` e `consultar_fontes` para obter o ID e a versão de um modelo de fontes do EM. O modelo de fontes reúne regras, condições, vínculos, permissões e tipos de equipamento. A versão precisa estar atribuída ao tipo da OS para gerar a prévia. Administradores podem preparar um modelo de fontes no catálogo EM pelo comando `alterar_modelo_de_fontes`, usando as mesmas operações do editor web.
2. Use `cadastrar_modelo` com um caminho absoluto `.docx` ou com um link direto HTTPS autorizado. Adicione o domínio do acervo a `EM_REPORTS_WORD_HOSTS` quando for externo ao EM. Use um link assinado vigente para arquivos privados. Se o Word legado tiver um objeto OLE com imagem de prévia interna ou referência ao template do computador de origem, `fixar_aparencia_legada` grava uma cópia com a imagem estática e registra o hash do original.
3. Use `mapear_campos` para relacionar as variáveis DocxTemplate a campos vinculados da versão EM. Use `cell` com linha e coluna de base zero para extrair uma célula de tabela ou `column` para uma lista. Para uma imagem, escolha `as: "image"` e, se necessário, `width_mm`. Reserve `null` para um campo dispensado após revisão. O documento pode usar condições Jinja e laços simples sobre tabelas e galerias.
4. Gere a prévia com uma OS autorizada e confira o Word e o PDF. Solicite a publicação da revisão com os tipos de equipamento e o identificador da prévia. Os tipos escolhidos precisam ter a versão das fontes atribuída. Cada revisão publicada mantém o seu Word e os vínculos originais.

Antes de salvar os vínculos, use `sugerir_vinculos_word` com o ID do modelo. A ferramenta propõe correspondências exatas e mostra ambiguidades, o tipo e a unidade cadastrados nas perguntas. Os vínculos e as dispensas existentes ficam registrados na consulta. Para conferir o impacto de uma alteração, informe o ID do rascunho ou da versão publicada em `formulario_novo`. Quando houver mais de uma origem possível, informe também `formulario_origem`. Use `mapear_campos` após revisar as sugestões.

O conversor usa a exportação nativa do Microsoft Word. A credencial local fica protegida pelo Windows DPAPI e expira com a sessão corporativa. Use `desconectar_em` para remover a credencial desta instalação.

## Importar um modelo de formulário

1. Peça `baixar_exemplo_formulario`. O MCP salva o XLSX de exemplo na pasta de saída. Edite a aba **Perguntas** com a ordem, o enunciado, o tipo de entrada, a unidade quando aplicável, a obrigatoriedade, a tag e as opções de escolha.
2. Peça `validar_modelo_formulario` com o caminho absoluto do XLSX e o título. O EM informa as pendências por linha e coluna. Use uma tag única para perguntas vinculadas a relatórios. A unidade distingue `MΩ` de `mΩ`.
3. Peça `importar_modelo_formulario` com o mesmo arquivo e título. O EM verifica a permissão de gerenciamento e salva um rascunho na sua oficina. Abra o link devolvido, confira a prévia e use **Publicar versão** no portal quando desejar. Repetir o envio do mesmo arquivo e título recupera o rascunho da importação.

## Consultar projetos e células

- Peça “Em que célula está a OS 2026-06-16987, quais etapas faltam e quais estão bloqueadas?”. `consultar_projeto` mostra as células com apontamentos em execução ou pausados, o roteiro em ordem, a agenda, as dependências do Gantt e as aprovações pendentes que você pode consultar. Quando faltar um apontamento válido, a ferramenta informa o estado da leitura.
- Peça “Mostre as entradas previstas na Peritagem Mecânica nos próximos cinco dias e os dias com sobrecarga”. `consultar_fila_celula` aceita o nome completo ou o UUID. A janela começa hoje em São Paulo e inclui dias corridos. Use os filtros `em_execucao`, `pausadas`, `previstas`, `bloqueadas` ou `sem_data` e siga `proxima_pagina`. O início planejado é a referência para as chegadas previstas.
- A capacidade diária cobre os recursos com reserva em etapas abertas da célula naquele dia. A sobrecarga compara o calendário de cada recurso com todas as reservas dele na oficina. A consulta separa pessoas e máquinas, mostra a cobertura e sinaliza quando o período está sem reservas registradas. As duas ferramentas exigem acesso a Projetos e Planejamento no EM.

[Portal EM](https://em-web-production.up.railway.app)

Para Claude web e Copilot no Teams, siga a [configuração do MCP hospedado](./hospedado.md).
