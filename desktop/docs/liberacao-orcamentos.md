# Liberação de projeto para Orçamentos

O serviço de e-mail do EM no Railway usa o Brevo para avisar Orçamentos quando uma liberação feita no Android torna visível a alocação de destino, no status previsto pelo fluxo. A origem pode ser qualquer célula da oficina. A regra utiliza a célula de destino cadastrada por UUID em `rm_private.budget_release_cells`. Para a BMA, cadastre a célula **Orçamentos** com o UUID da própria oficina após conferir que há um único cadastro.

A rota nativa usa o comprovante autorizado pelo servidor. O Operacional Web usa a mesma RPC de decisão, com origem distinta na autorização. A liberação entra na fila na mesma transação da decisão e guarda o identificador do log, o protocolo, a oficina e os dados apresentados no e-mail. Quando há várias aprovações bloqueantes, a última liberação válida torna o destino disponível. O Android pode concluir o protocolo depois de reconectar. Retentativas do mesmo protocolo preservam o evento. Liberações novas após retorno para retrabalho têm novos identificadores.

## E-mail e automação

O assunto é **EM | Liberação de projeto para orçamento – OS {número}** quando há OS. O corpo em HTML e a versão em texto incluem oficina, cliente, equipamento, etapa de origem, destino, aprovador, horário de Brasília e observações. Os botões apontam para o projeto e o QR no EM, com acesso de acordo com as permissões do portal.

O anexo `em-orcamento-liberacao-v1.json.txt` contém JSON em UTF-8. O consumidor verifica o remetente, o nome exato do arquivo, o domínio do EM e `schema_version=1`. O campo `event_type` é `em.orcamento.projeto_liberado`. Use `event_id`, o UUID do log de aprovação, para deduplicar. `ocorrido_em` tem fuso explícito. `oficina`, `projeto` e `liberacao` carregam o contexto congelado no momento da decisão. `url_projeto` e `url_qr` são URLs do EM. Dados opcionais ausentes têm valor JSON `null`.

## Produção

1. Aplicar a migration `179_rm_budget_release_notifications.sql` no Supabase do EM. A etapa de configuração registra apenas a célula de Orçamentos da oficina autorizada.
2. Publicar o worker dedicado `em-receiving-mail` com `Dockerfile.worker`. O envio usa a mesma credencial `BREVO_API_KEY`, o mesmo remetente `digital@mielectric.com.br` e a mesma origem do portal já configurados no worker. A fila de Orçamentos tem sua própria chave de ativação.
3. Configurar `EM_BUDGET_MAIL_RECIPIENTS` com a lista vigente da BMA e ativar `EM_BUDGET_MAIL_ENABLED=true`.

~~~json
{"BMA":{"to":["softdev05@mielectric.com.br","jlemos@mielectric.com.br","hpimenta@mielectric.com.br","gteles@mielectric.com.br","planejamentows@mielectric.com.br","mferreira@mielectric.com.br","msilva@mielectric.com.br","gcarvalho@mielectric.com.br","fesilva@mielectric.com.br"],"cc":["daraujo@mielectric.com.br","klima@mielectric.com.br","pgomes@mielectric.com.br"]}}
~~~

A fila registra aceite do Brevo, identificador da mensagem, destinatários e códigos de erro. Falhas transitórias seguem a janela de retentativa de 14 minutos do EM. Resultado sem confirmação fora da janela ou chave repetida no Brevo fica em conferência. Para pausar o envio, desabilite `EM_BUDGET_MAIL_ENABLED`. Uma oficina só recebe pela própria rota.
