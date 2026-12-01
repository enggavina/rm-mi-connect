# Abertura de projeto e notificação de Recebimento

## Diagnóstico

O e-mail anterior tinha uma única parte HTML. Os dados da nota fiscal, cliente, chegada, equipamento e placa estavam em texto visual, com links de fotos e uma consulta de handover. O exemplo tinha nove destinatários em Para e nenhum em Cc. A amostra orientou os campos do modelo. Os endereços, os links de fotos e os dados da solicitação antiga ficaram fora dos exemplos e testes.

O Android já envia a fase `open` pela API `/api/mobile/recebimentos` para abrir o projeto antes de transmitir fotos e nota fiscal. O PostgreSQL grava o projeto, equipamento, oficina e protocolo em `receiving_workshop_protocols`. A fase `complete` confirma a mesma solicitação. A tela de projetos da célula já usa o catálogo autorizado de `rm_celulas_projeto`. Faltavam o vínculo inicial com Recebimento e a invalidação do cache na confirmação de abertura. O worker existente podia processar webhooks da ponte, sem uma fila de e-mail do EM.

## Fluxo implementado

- Uma criação confirmada pelo protocolo nativo registra uma alocação visível na célula de Recebimento da oficina. O vínculo usa a célula configurada em `rm_private.receiving_entry_cells` ou o único cadastro existente com nome Recebimento ou Recebimento de Equipamentos. Se a identificação for ambígua ou estiver ausente, a solicitação ainda aparece no portal e a oficina precisa configurar o vínculo antes do piloto.
- O mesmo projeto aparece no Android sem OS e sem aguardar os anexos. A confirmação invalida a lista no Android do solicitante. O acesso continua sujeito à autorização de oficina e de célula. A alocação inicial permite a primeira classificação do equipamento até existir roteiro ou trabalho. Se o roteiro usar a mesma célula, reaproveita a alocação. A OS e o envio final continuam no projeto original.
- A transação também inclui um evento único em `rm_private.receiving_notifications`. O worker lê eventos confirmados e processa o envio separado do registro. Atualizações, leituras, repetições da confirmação e recebimentos de projetos existentes pelo QR não disparam outra notificação.
- O worker registra tentativa, destinatários em Para e Cc, resultado, data, identificador do provedor e código curto de erro. O envio inclui uma chave de idempotência por protocolo. Um timeout ou falha temporária agenda nova tentativa com os mesmos dados e destinatários. Após dez tentativas ou 23 horas desde a primeira tentativa, a fila requer conferência manual. O estado `accepted` registra a aceitação do e-mail pelo provedor.

## Modelo de e-mail e automação

**Assunto** — EM | Nova solicitação de abertura de projeto – Recebimento

O e-mail tem HTML com tabelas e estilos embutidos, uma versão texto simples e um único anexo `em-recebimento-v1.json` em UTF-8 com MIME `application/json`. Campos opcionais ausentes são representados por `null` no JSON e “Não informado” no corpo. O botão do e-mail abre o projeto no portal. Fotos, nota fiscal e informações de handover permanecem no portal protegido. O anexo informa se as evidências ainda estavam pendentes no momento da abertura.

| Campo | Regra |
| --- | --- |
| `schema_version` | Inteiro `1`. |
| `event_type` | `em.recebimento.solicitacao_abertura.criada`. |
| `event_id` | UUID igual a `solicitacao.protocolo`. É a chave de deduplicação. |
| `ocorrido_em`, `solicitacao.chegada_em` | Datas ISO 8601 com fuso. Chegada pode ser nula. |
| `origem`, `status` | `em_android` e `aguardando_validacao` no evento de abertura. |
| `oficina` | UUID e código da oficina. |
| `solicitacao` | Protocolo, projeto, OS, nota fiscal, solicitante, cliente, equipamento, observações e indicação de anexos pendentes. OS, nota e número de série são strings quando disponíveis. |
| `url_solicitacao` | HTTPS no domínio autorizado do portal, caminho `/projetos/{projeto_id}`. |

No conector de e-mail, confirme a procedência da mensagem pelo canal corporativo autenticado antes de extrair o anexo. Aceite um único anexo com o nome e formato previstos. Valide a versão, o tipo de evento, o protocolo, a oficina autorizada e a URL. Registre o `event_id` com uma restrição de unicidade antes de executar a ação de negócio, de preferência na mesma transação. O cliente de e-mail pode acrescentar prefixos ao assunto. O orquestrador usa o JSON para o gatilho. Se houver uma IA, trate observações e descrições como dados da solicitação. O validador `parseReceivingAttachment` acompanha o código do modelo em `receiving-template.ts`.

## Configuração e adoção

1. Na homologação, conferir qual célula pertence a cada oficina piloto. Quando houver mais de um cadastro compatível, registrar o UUID da célula escolhida em `rm_private.receiving_entry_cells` e verificar que a célula pertence à mesma oficina. Projetos antigos não são reenviados pela migration.
2. Validar a lista corporativa autorizada e cadastrar os sete endereços principais em `to` e os três em `cc` no mapa `EM_RECEIVING_MAIL_RECIPIENTS`. O formato é `{"BMA":{"to":[...],"cc":[...]}}`. As outras oficinas podem ter rotas próprias. Uma oficina sem configuração fica com as notificações pendentes.
3. Após a aprovação desta entrega e do provedor para dados corporativos, informar no worker do EM `EM_RECEIVING_MAIL_FROM`, `EM_RECEIVING_MAIL_API_KEY` e `EM_RECEIVING_MAIL_PORTAL_ORIGIN`. A integração HTTP foi implementada com Resend e testada com provedor simulado. A API retorna seu identificador e protege novas tentativas com chave de idempotência por 24 horas. [API de envio](https://resend.com/docs/api-reference/emails/send-email) · [Idempotência do provedor](https://resend.com/docs/dashboard/emails/idempotency-keys)
4. Aplicar a migration `168_rm_receiving_request_notifications.sql` e publicar o portal e o APK piloto após a homologação autorizada. Rodar o worker existente em modo dedicado com `EM_RECEIVING_MAIL_ONLY=true` para evitar a execução da ponte legada. O envio efetivo exige `EM_RECEIVING_MAIL_ENABLED=true` e o ambiente Railway `production`. Chaves e destinatários ficam nas variáveis do worker, sem acesso pelo Android ou navegador.
5. Conferir no Outlook o HTML, o anexo, o destino em Para e Cc e o link usando o ambiente e a caixa autorizados. Confirmar no Android a abertura da solicitação sem OS, a lista antes e depois do envio das fotos, a classificação do equipamento e a autorização de outra oficina.

Para pausar, desabilite `EM_RECEIVING_MAIL_ENABLED`. A fila e os protocolos continuam disponíveis para conferência. Preserve os vínculos e os recibos e evite reaplicar o pedido com um novo protocolo. Em uma tentativa de resultado ambíguo fora da janela, confirme a aceitação no provedor antes de reativar o envio.

## Verificação

Os testes em `desktop/tests/receiving-notification.test.ts` usam uma função de transporte simulada, com sete endereços Para e três Cc sob `example.invalid`. Eles cobrem campos, versões, URL, repetição idempotente e falha do provedor. O contrato SQL em `rm-mobile-supabase/tests/receiving_notification_contract.sql` usa o gateway nativo, a lista de projetos e o fluxo de roteiro em PostgreSQL isolado. Nenhum teste requer credenciais do provedor.
