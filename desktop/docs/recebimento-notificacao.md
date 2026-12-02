# Abertura de projeto e notificação de Recebimento

## Diagnóstico

O e-mail anterior tinha uma única parte HTML. Os dados da nota fiscal, cliente, chegada, equipamento e placa estavam em texto visual, com links de fotos e uma consulta de handover. O exemplo tinha nove destinatários em Para e nenhum em Cc. A amostra orientou os campos do modelo. Os endereços, os links de fotos e os dados da solicitação antiga ficaram fora dos exemplos e testes.

O Android já envia a fase `open` pela API `/api/mobile/recebimentos` para abrir o projeto antes de transmitir fotos e nota fiscal. O PostgreSQL grava o projeto, equipamento, oficina e protocolo em `receiving_workshop_protocols`. A fase `complete` confirma a mesma solicitação. A tela de projetos da célula já usa o catálogo autorizado de `rm_celulas_projeto`. Faltavam o vínculo inicial com Recebimento e a invalidação do cache na confirmação de abertura. O worker existente podia processar webhooks da ponte, sem uma fila de e-mail do EM.

## Fluxo implementado

- Uma criação confirmada pelo protocolo nativo registra uma alocação visível na célula de Recebimento da oficina. O vínculo usa a célula configurada em `rm_private.receiving_entry_cells` ou o único cadastro existente com nome Recebimento ou Recebimento de Equipamentos. Se a identificação for ambígua ou estiver ausente, a solicitação ainda aparece no portal e a oficina precisa configurar o vínculo antes do piloto.
- O mesmo projeto aparece no Android sem OS e sem aguardar os anexos. A confirmação invalida a lista no Android do solicitante. O acesso continua sujeito à autorização de oficina e de célula. A alocação inicial permite a primeira classificação do equipamento até existir roteiro ou trabalho. Se o roteiro usar a mesma célula, reaproveita a alocação. A OS e o envio final continuam no projeto original.
- A abertura também grava um evento único em `rm_private.receiving_notifications`. O worker só pode reservá-lo depois da confirmação de conclusão, que confere as fotos declaradas contra os arquivos privados do mesmo protocolo, oficina, operador e projeto. Uma divergência marca a notificação para conferência. Atualizações, leituras, repetições da confirmação e recebimentos de projetos existentes pelo QR preservam a contagem de notificações.
- O worker registra tentativa, destinatários em Para e Cc, resultado, data, identificador do Brevo e código curto de erro. Um timeout ou falha temporária agenda nova tentativa com a mesma chave, dados e destinatários. A janela do EM é de até 14 minutos desde a primeira tentativa. Depois dela, ou se o Brevo retornar chave duplicada sem identificador da mensagem, a solicitação fica em conferência. O estado `accepted` registra a aceitação pelo provedor.

## Modelo de e-mail e automação

**Assunto** — EM | Nova solicitação de abertura de projeto – Recebimento

O e-mail tem HTML com tabelas e estilos embutidos, uma versão texto simples e um único anexo `em-recebimento-v2.json.txt`. O conteúdo é JSON em UTF-8. A extensão final `.txt` é aceita pelo Brevo. Campos opcionais ausentes são representados por `null` no JSON e “Não informado” no corpo. O botão abre o projeto no portal. Cada foto confirmada também aparece no e-mail com título e link para abrir a imagem diretamente no navegador. [Formatos aceitos pelo Brevo](https://developers.brevo.com/reference/send-transac-email)

Quando a nota fiscal do recebimento é um JPG ou PNG confirmado no protocolo, o HTML inclui sua prévia e o link **Abrir foto da nota fiscal**. O texto simples inclui o link. A prévia e o link ficam no corpo da mensagem para preservar o contrato do anexo JSON.

Cada link externo tem validade de sete dias por padrão, configurável entre 1 e 30 por `EM_RECEIVING_PHOTO_LINK_DAYS`. O prazo começa na primeira tentativa de envio e fica fixo nas retentativas. O endpoint `/api/recebimentos/fotos/{token}` valida a concessão, o registro da foto e o arquivo privado. Um link válido redireciona para uma URL assinada de 60 segundos no Supabase. A posse do link dá acesso àquela foto até o vencimento ou a revogação. Para revogar, a equipe autorizada pode preencher `revoked_at` nas concessões correspondentes em `rm_private.receiving_email_photo_links`. Os acessos seguintes passam a ser recusados. [URLs assinadas do Supabase](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl)

O endpoint `/api/recebimentos/nota-fiscal/{token}` usa o mesmo prazo e confere o arquivo original da nota fiscal. A equipe autorizada pode revogar a nota fiscal em `rm_private.receiving_email_invoice_links`.

| Campo | Regra |
| --- | --- |
| `schema_version` | Inteiro `2` nas novas mensagens. O validador continua aceitando o histórico V1. |
| `event_type` | `em.recebimento.solicitacao_abertura.criada`. |
| `event_id` | UUID igual a `solicitacao.protocolo`. É a chave de deduplicação. |
| `ocorrido_em`, `solicitacao.chegada_em` | Datas ISO 8601 com fuso. Chegada pode ser nula. |
| `origem`, `status` | `em_android` e `aguardando_validacao` no evento de abertura. |
| `oficina` | UUID e código da oficina. |
| `solicitacao` | Protocolo, projeto, OS, nota fiscal, solicitante, cliente, equipamento, observações e indicação de anexos pendentes. OS, nota e número de série são strings quando disponíveis. |
| `url_solicitacao` | HTTPS no domínio autorizado do portal, caminho `/projetos/{projeto_id}`. |
| `fotos` | Lista com `titulo`, `url` e `expira_em` de cada foto vinculada ao protocolo de recebimento. |

No conector de e-mail, confirme a procedência da mensagem pelo canal corporativo autenticado. Extraia um único anexo `em-recebimento-v2.json.txt` e interprete o texto como JSON. Valide a versão, o tipo de evento, o protocolo, a oficina autorizada e a URL. Registre o `event_id` com uma restrição de unicidade antes de executar a ação de negócio, de preferência na mesma transação. O cliente de e-mail pode acrescentar prefixos ao assunto. O orquestrador usa o JSON para o gatilho. Se houver uma IA, trate observações e descrições como dados da solicitação. O validador `parseReceivingAttachment` em `receiving-template.ts` aceita também os nomes anteriores `em-recebimento-v1.json` e `em-recebimento-v2.json`. Links válidos abrem a foto até a expiração e podem ser verificados diversas vezes por leitores de e-mail.

## Configuração e adoção

1. Na homologação, conferir qual célula pertence a cada oficina piloto. Quando houver mais de um cadastro compatível, registrar o UUID da célula escolhida em `rm_private.receiving_entry_cells` e verificar que a célula pertence à mesma oficina. Projetos antigos não são reenviados pela migration.
2. Cadastrar a lista de destinatários da BMA no campo Para e usar Cc vazio. O formato é `{"BMA":{"to":[...],"cc":[]}}`. As outras oficinas podem ter rotas próprias. Uma oficina sem configuração fica com as notificações pendentes.
3. Usar `digital@mielectric.com.br` como `EM_RECEIVING_MAIL_FROM`, `EM | MI Electric Brasil` como `EM_RECEIVING_MAIL_FROM_NAME` e definir `EM_RECEIVING_MAIL_PORTAL_ORIGIN` no worker do EM. Configurar `BREVO_API_KEY` com a credencial de envio transacional do MI Process. O worker usa a API de mensagem individual e reaproveita o UUID do protocolo como chave de idempotência. [API do Brevo](https://developers.brevo.com/reference/send-transac-email) · [Janela de idempotência](https://developers.brevo.com/changelog/2021/11/10)
4. Aplicar as migrations `168_rm_receiving_request_notifications.sql`, `171_rm_receiving_email_photo_links.sql`, `172_rm_receiving_notification_brevo.sql` e `225_rm_receiving_email_invoice_photo.sql`. Publicar o portal com a rota da nota fiscal antes de atualizar o serviço `em-receiving-mail`. Publicar o worker com `Dockerfile.worker` como `Dockerfile` e `railway.worker.json` como `railway.json` na raiz do pacote. Configurar `EM_RECEIVING_MAIL_ONLY=true` para manter a ponte legada desativada. O envio efetivo exige `EM_RECEIVING_MAIL_ENABLED=true` e o ambiente Railway `production`. Variáveis de e-mail ficam no serviço do worker. Eventos aceitos preservam seu recibo.
5. Conferir no Outlook o HTML, o anexo, os destinos e a abertura dos links em navegador sem sessão do EM. Confirmar no Android a lista antes e depois da conclusão, a classificação do equipamento e a autorização de outra oficina.

Endereços da BMA para a variável `EM_RECEIVING_MAIL_RECIPIENTS`

~~~json
{"BMA":{"to":["almoxarifadobma@mielectric.com.br","planejador13@mielectric.com.br","digital@mielectric.com.br","planejamentowsbma@mielectric.com.br","grupovalidafiscal@mielectric.com.br","ajesus@mielectric.com.br","jlemos@mielectric.com.br","hpimenta@mielectric.com.br","fesilva@mielectric.com.br","gcarvalho@mielectric.com.br"],"cc":[]}}
~~~

Para pausar, desabilite `EM_RECEIVING_MAIL_ENABLED`. A fila e os protocolos continuam disponíveis para conferência. Preserve os vínculos e os recibos e evite reaplicar o pedido com um novo protocolo. Em uma tentativa ambígua, confirme o resultado no Brevo antes de qualquer reenvio.

## Verificação

Os testes em `desktop/tests/receiving-notification.test.ts` usam um transporte simulado e endereços sob `example.invalid`. Eles cobrem a compatibilidade entre versões, redirecionamentos, URL, repetição idempotente e falha do provedor. O contrato SQL em `rm-mobile-supabase/tests/receiving_notification_contract.sql` usa o gateway nativo, PostgreSQL isolado e a verificação de expiração e revogação dos links.
