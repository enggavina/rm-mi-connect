# MCP hospedado de Relatórios do EM

O endpoint Streamable HTTP é `https://em-web-production.up.railway.app/mcp/relatorios`. A API usa o login Microsoft de cada usuário e consulta a oficina e a permissão vigente no EM. O DOCX usa a mesma revisão privada do catálogo e o mesmo preenchimento do Windows. O servidor exporta o PDF com LibreOffice. Compare tabelas, fontes, imagens e paginação com o Word para desktop antes de habilitar a emissão hospedada.

## Claude web

O proprietário de um workspace Claude Team ou Enterprise adiciona `Relatórios do EM` em **Settings → Connectors → Add custom connector**. Informe o endpoint HTTPS e `em-relatorios-claude` como Client ID nas opções avançadas. No EM, cadastre esse ID em `EM_REPORTS_OAUTH_CLIENTS` com o callback exato `https://claude.ai/api/mcp/auth_callback`. Se o cadastro usar segredo, configure-o no conector e guarde apenas seu SHA-256 no registro do EM. No Claude, cada usuário conecta a própria conta Microsoft do EM e seleciona o conector na conversa. [Conectores Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## Agente interno no Copilot Studio

1. Crie `Relatórios do EM` no ambiente corporativo autorizado. Em **Tools → Add a tool → Model Context Protocol**, informe o endpoint HTTPS e selecione OAuth 2.0 manual. Use o ID `em-relatorios-teams` e um segredo aleatório exclusivo do conector. O EM registra o SHA-256 desse segredo e a URI de redirecionamento exata exibida pelo assistente de configuração. O fluxo usa Authorization Code com PKCE S256 e o escopo `em.reports`. A autorização usa `/mcp/relatorios/oauth/authorize` no domínio do EM. O token e a renovação usam `/mcp/relatorios/oauth/token`. [Configuração no Copilot Studio](https://learn.microsoft.com/microsoft-copilot-studio/mcp-add-existing-server-to-agent)
2. Configure a ferramenta com credenciais do usuário final. No agente, exija autenticação Microsoft e restrinja a distribuição no Teams ao público interno autorizado. Cada usuário concede acesso no EM com a própria conta. O agente pede confirmação antes de chamar `publicar_modelo` ou `enviar_pdf` e guarda o identificador `geracao` no tópico enquanto processa a solicitação. [Autenticação de ferramentas](https://learn.microsoft.com/microsoft-copilot-studio/configure-enduser-authentication)
3. Habilite anexos no agente. Importe [o conector de anexos](./teams-anexos.openapi.json) com um segundo Client ID `em-relatorios-teams-anexos`, credencial própria, redirecionamento exato e OAuth por usuário. No tópico de cadastro, use `First(System.Activity.Attachments)` ou a resposta a uma pergunta do tipo **File**. Passe `.Name` para `nome` e `.Content` para `conteudo_base64` como valores Power Fx do conector. Obtenha `modelo`, `versao_fontes` e `revisao` pelas ferramentas do catálogo e confirme a revisão atual. O conector envia o arquivo ao EM e devolve o status do rascunho, as tags e o link do catálogo. [Entrada de arquivos no Copilot Studio](https://learn.microsoft.com/microsoft-copilot-studio/guidance/pass-files-to-connectors)
4. Salve, publique no canal **Teams e Microsoft 365 Copilot** e teste primeiro numa conversa individual da conta piloto. Confira que o agente usa a conexão do usuário final no MCP e no conector de anexos. [Canal do Teams](https://learn.microsoft.com/microsoft-copilot-studio/publication-add-bot-to-microsoft-teams)

## Usar os relatórios

1. Informe a OS, peça os modelos Word e selecione a versão e a ocorrência exata. Para um modelo novo, cadastre o Word como rascunho e mapeie as tags com os campos da versão das fontes.
2. Abra o Word e o PDF da prévia com a sua sessão no portal EM. As gerações hospedadas têm links de revisão válidos por até 55 minutos. Se a página pedir login, entre no portal e abra o mesmo link. Publique a versão Word após conferir a prévia e os tipos de equipamento.
3. Peça a geração pelo Word publicado. Para anexar ao projeto, peça o envio da geração informada. Uma retentativa reutiliza a mesma geração. Uma reemissão usa nova geração e preserva as revisões anteriores. Confira o PDF privado e o dossiê no portal. A Engenharia registra o aceite na aba Relatórios da revisão emitida.

## Configuração do EM

Defina `EM_REPORTS_HOSTED_ENABLED=true` e `EM_REPORTS_OAUTH_CLIENTS` no serviço Railway `em-web` após o teste isolado e a conferência do conversor. A lista de clientes contém `id`, `label`, `redirectUris` e, para clientes confidenciais, `secretSha256`. Registre apenas os redirecionamentos exatos exibidos pelos clientes. O token dura cinco minutos. O refresh rotativo deve ser usado em até nove minutos e segue a validade da sessão corporativa. O acesso do usuário é verificado novamente na geração, no envio e no download.
