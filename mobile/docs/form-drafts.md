# Rascunhos de inspeção no EM Android

## Diagnóstico

O cartão do projeto abre `FormScreen` com o projeto, a célula e o modelo. A alocação em `rm_celulas_projeto` define os modelos disponíveis. O projeto em `rm_projetos` referencia o equipamento. `rm_forms`, `rm_questoes` e `rm_itens_questoes` definem o formulário. A emissão passa por `rm_submit_form_inspection_v1` e grava em `rm_registros_formulario` e `rm_respostas`. A correção de um registro devolvido passa por `rm_submit_form_revision_v1` e trabalha com as questões sinalizadas.

O Android usa SQLite privado por conta do dispositivo, com uma fila de gravação por transação e arquivos no diretório privado do aplicativo. `local_form_drafts`, `local_answer_payload` e `local_respostas_draft` guardam texto, opções, datas, fotos e assinaturas. O cache de projetos fornece o modelo offline. A identificação do operador vem da matrícula e palavra-chave e a oficina vem da Central de Acessos. A sincronização existente envia mídias e a mutação com um UUID durável. O portal e os relatórios consultam o registro definitivo.

A abertura do editor cria um rascunho automaticamente. Dois acessos ao mesmo tempo podem disputar a criação. As perguntas e opções vêm do catálogo corrente, inclusive em um rascunho antigo. O envio lê as respostas antes de reservar o estado na fila. Uma edição concorrente nesse intervalo pode ficar fora da carga. As respostas temporárias continuam no SQLite após a confirmação. O legado `rm_respostas_temp` já participa de bloqueios de engenharia e tem outro ciclo de vida.

## Decisões para a entrega

- Separar consulta e início do preenchimento. Preservar a regra observada de um preenchimento em aberto por operador, projeto, célula e formulário, com novos preenchimentos permitidos depois de concluir o anterior. Uma correção em andamento conserva as regras de revisão existentes.
- Fixar a definição carregada no início, incluindo perguntas, opções e equipamento. Manter as respostas e detectar mudança do catálogo antes de enviar. Um rascunho legado recebe os metadados na primeira retomada quando suas respostas ainda correspondem ao catálogo.
- Persistir edições, remoções e controles de mídia pelo mesmo SQLite antes de qualquer tentativa remota. Reservar a submissão na mesma transação que confirma a versão local congelada. Apagar as respostas temporárias da inspeção somente após um recibo correspondente. O protocolo permanece consultável na fila de envios concluídos.
- Usar uma área privada de rascunhos para o compartilhamento entre tablets do mesmo operador e oficina. O servidor precisa resolver a alocação e a versão do modelo e usar revisão monotônica. Um conflito deve preservar as duas versões e exigir ação explícita para recuperar a remota. O envio precisa conferir a revisão na própria transação de gravação definitiva.
- Reaproveitar o armazenamento privado para mídias, com autorização por identificador do rascunho. Mídias em edição devem permanecer separadas dos consumidores definitivos até a consolidação. O sistema atual oferece fotos e assinaturas nas perguntas. Arquivos genéricos e regras condicionais arbitrárias não fazem parte dos tipos renderizados hoje.

## Aceite

1. Diagnóstico do fluxo, dados e integração existentes.
2. Ciclo local persistente com início explícito, retomada, salvamento manual, progresso e confirmação de envio.
3. Sincronização de rascunhos por operador e oficina, com revisão e conflitos entre tablets.
4. Continuidade remota de mídias, finalização atômica e testes das integrações definitivas.
5. Homologação online e offline, evidências e instruções de adoção e rollback.

## Fluxo do operador

1. Abra um formulário do projeto e toque em **Iniciar preenchimento**. Um formulário com rascunho apresenta **Continuar preenchimento**. Para iniciar sem conexão, abra ou prepare o projeto no Android enquanto ele estiver online.
2. As alterações são gravadas no aparelho ao editar. Use **Salvar rascunho** para registrar o horário da última gravação e pedir a sincronização imediata quando houver conexão. O painel mostra o progresso e a última gravação. O rótulo **Rascunho sincronizado** exige um recibo do servidor.
3. Em outro tablet, identifique o mesmo operador da mesma oficina e abra o formulário online para recuperar a última revisão sincronizada. As respostas e as referências de foto e assinatura são carregadas com o modelo original. Para abrir as evidências offline, carregue-as no aparelho enquanto ainda estiver online.
4. Se outro tablet gravar primeiro, abra **Conferir versão do servidor**. É possível consultar as respostas, inclusive mídias, e adotar essa versão. A cópia anterior continua consultável no tablet em **Consultar respostas preservadas no tablet**. Se o servidor já finalizou o formulário ou o catálogo mudou, o app sinaliza o conflito e conserva o conteúdo para conferência.
5. Toque em **Finalizar e enviar**, confira as questões obrigatórias e confirme. Sem conexão, a tela exibe **Aguardando conexão** e mantém o protocolo. O status **Registro confirmado no banco** depende do recibo. Se a conferência do servidor exigir ajustes, reabra o formulário a partir da confirmação.

## Persistência e contratos

| Estrutura | Conteúdo e responsabilidade |
| --- | --- |
| `local_form_drafts`, `local_answer_payload`, `local_respostas_draft` | Identidade, vínculo com o projeto, respostas, anexos no diretório privado do Android e estado da fila. |
| `local_form_draft_state` | Oficina, versão congelada do modelo e equipamento, revisão do SQLite e data da última edição. |
| `local_form_draft_remote` | Última revisão remota reconhecida, geração local enviada, comando pendente persistido e sinal de conflito. |
| `local_form_draft_conflicts` | Cópias locais preservadas quando o operador escolhe a versão do servidor. |
| `local_form_draft_outbox_reviews` | Protocolos que precisam de conferência antes de voltar à fila automática. |
| `rm_private.mobile_inspection_drafts` | Slot único por oficina, operador, alocação e modelo. Guarda a visão congelada do formulário, as respostas e a autoria por dispositivo. |
| `rm_private.mobile_inspection_draft_saves` | UUID de cada salvamento, revisão, dispositivo, horário e hash. Um reenvio idêntico devolve o recibo original. |
| `rm_registros_formulario`, `rm_respostas` | Registro e respostas definitivas. Continuam sendo a origem da consulta, análise de engenharia, aprovações, indicadores e relatórios. |

A migration `244_rm_mobile_inspection_drafts.sql` adiciona as tabelas privadas e a função `rm_mobile_inspection_draft_v1`. O endpoint `POST /api/mobile/formularios/rascunho` aceita `read` e `save`. O servidor valida o JWT do tablet, a delegação do operador, a oficina informada pela Central de Acessos, a célula, a alocação e o modelo. Os papéis públicos e autenticados carecem de acesso direto à função e às tabelas de rascunhos.

O Android reusa o SQLite e a fila de saída. A gravação local antecede a cópia para o servidor. Os envios automáticos são agrupados após 900 ms de inatividade, com nova tentativa ao voltar à conexão ou durante o ciclo de sincronização. Se houver interrupção após o servidor receber uma revisão, o UUID e a carga pendente permanecem no SQLite para repetição exata. A resolução compara a revisão conhecida, preserva a versão remota e arquiva a versão local antes de qualquer substituição explícita.

Fotos e assinaturas usam a reserva de upload existente, uma pasta privada de Storage e um vínculo com o protocolo estável. O servidor valida o projeto, oficina, operador, tipo e integridade do objeto. Uma evidência de rascunho só é legível após ser associada às respostas temporárias. O preenchimento preserva as mesmas questões da inspeção existente, inclusive texto, número, data e hora, escolhas, colaborador, cliente, foto e assinatura.

A confirmação chama o gateway de mutação existente. A reserva da fila verifica a geração do SQLite. No PostgreSQL, o bloqueio do projeto e a revisão do rascunho protegem a gravação definitiva e a exclusão restrita àquele rascunho, na mesma transação. Um retorno ambíguo de salvamento só é reconhecido pelo recibo exato do mesmo dispositivo. A fila mantém o protocolo mesmo depois de apagar o rascunho local confirmado. Formulários em revisão de engenharia continuam seguindo o fluxo de correção vigente.

## Verificação e adoção

- `npm run typecheck` e `npm test` no Android exercitam o armazenamento, o reconhecimento de recibos e a regressão do app.
- `npm run typecheck` e `npm test` no portal verificam a integração do endpoint e os contratos existentes.
- `rm-mobile-supabase/tests/run-local-tests.ps1` executa a migration e o contrato incluído por `mobile_project_cache.sql`. O contrato verifica dois tablets, dois operadores, duas oficinas, salvamento parcial, fotos e assinatura, edição concorrente, modelo desatualizado, falha de finalização, envio sem salvamento remoto prévio e repetição idempotente.
- Na homologação integrada, repetir no Android a sequência iniciar, editar, forçar encerramento, reabrir, fotografar, assinar, finalizar offline e reconectar. Confirmar a gravação no portal, a visibilidade das evidências e a ausência de respostas oficiais antes do recibo. Repetir a retomada em outro tablet do mesmo operador, seguida de um conflito real entre revisões.

Para uma publicação aprovada, validar a migration numa cópia representativa, atualizar o portal que hospeda a API e habilitar `EXPO_PUBLIC_EM_FORM_DRAFTS=true` no APK piloto com catálogo, mutações e mídias escopados já configurados. A ativação fica desabilitada por padrão.

Para interromper a adoção, pausar novas distribuições do APK e manter disponíveis os contratos e o banco do piloto para leitura e drenagem dos protocolos. Manter a versão compatível nos tablets com rascunhos ativos. Voltar à versão ou configuração anterior só após resolver as filas e preservar as cópias existentes. Evitar remover a migration ou as tabelas durante o rollback operacional. Cópias locais de conflito seguem no aparelho até ser definida uma política de retenção.
