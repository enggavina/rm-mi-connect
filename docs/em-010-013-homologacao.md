# Homologação do pacote EM-010 a EM-013

O trabalho usa PostgreSQL isolado, dados de ensaio e consultas somente leitura ao inventário de produção. A publicação, a exclusão de produção e a migração dos formulários históricos dependem da autorização pedida no anexo.

## EM-010 · Projetos de demonstração

O inventário usa IDs e números conferidos com os manifestos de criação e com os recibos dos pilotos. Uma marcação textual gera uma linha pendente de validação. A consulta em `rm-mobile-supabase/scripts/em_010_project_inventory.sql` abre e encerra uma transação somente leitura. O roteiro antigo de demonstração é documentação. Os seeds e fixtures do repositório examinados pertencem aos ensaios.

O ensaio reconstitui, em banco local, os IDs confirmados e dependências representativas. Executa a exclusão existente do EM com autorização de administrador, versão do projeto e versão do grafo de dependências. O modelo, a célula, o cadastro do operador e as respostas de outro projeto permanecem disponíveis. A rotina existente guarda recibos e impede a recriação com o identificador original. Os leitores Web, Mobile e de indicadores foram consultados antes e depois da exclusão. Um tablet offline depende da próxima sincronização para receber a remoção.

O teste separa a simulação, a exclusão e a validação da recuperação. A simulação enumera as linhas do grafo por tabela. A exclusão local é confirmada em transação. A recuperação foi testada restaurando o dump anterior em outro banco local e conferindo os dez projetos recuperados.

Para uma execução autorizada em produção, confirmar a lista nominal e repetir a simulação com as versões atuais. Exportar o grafo de cada projeto e guardar cópias verificadas dos arquivos privados que pertençam exclusivamente a ele. O fluxo existente coloca os arquivos que gerencia na fila de limpeza. As mídias dos seeds antigos e demais objetos fora dessa fila exigem conferência pelo caminho exato e verificação de referências compartilhadas antes da retirada. A restauração deve começar em uma base isolada. Reconciliar linhas e arquivos por projeto com o estado atual e os recibos de exclusão antes de qualquer restauração seletiva em produção.

## EM-011 · Descrição do equipamento

O Recebimento registra a descrição de entrada em `rm_projetos.descricao_equipamento` e usa o campo `descricao` do equipamento quando existe equipamento vinculado. O vínculo é identificado por `rm_projetos.equipamento_id` e `rm_equipamentos.projeto_id`.

A tela de detalhes reutiliza o editor cadastral para oferecer edição direta da descrição. O mesmo backend valida oficina, permissão, vínculo, revisão concorrente e estado do projeto. O histórico existente em `rm_private.equipment_change_events` guarda autor, horário, projeto e valor anterior e posterior.

Para as consultas atuais, a descrição do equipamento vinculado tem precedência. A descrição registrada na entrada serve de referência para projetos sem descrição cadastral atual. O Web, a operação, a busca, o cache dos tablets e os novos relatórios usam essa regra. O texto original do Recebimento e os relatórios já emitidos continuam disponíveis.

## EM-012 · Filtro nos tablets

Os três estados iniciais pertencem à alocação operacional, em `rm_celulas_projeto.status`. A seleção múltipla chega ao backend em uma única consulta e é aplicada antes da paginação. As opções vêm dos estados oficiais e dos rótulos do catálogo. O cache usa a mesma combinação de estados que a consulta online.

A seleção fica na tela empilhada enquanto o operador consulta um projeto e retorna. A chave liga o estado à sessão, ao operador e à célula. As ações **Todos** e **Restaurar padrão** retornam ao escopo esperado sem alterar projetos nem a lógica de movimentação.

## EM-013 · Conclusão de formulários

O envio Web e Mobile passa pelo mesmo núcleo de validação obrigatória. O backend grava o estado `concluido`, horário, operador, respostas e recibo. A correção permanece autorizada pelo fluxo existente e o reenvio válido conclui o registro quando a última correção for respondida. A criação de novos modelos usa `usa_aprovacao=false`.

O formulário concluído aparece em Respondidos e pode alimentar o equipamento pelo EM-005. As aprovações de etapas e as demais aprovações continuam com suas regras. Os formulários aprovados no passado mantêm o status e o histórico já gravados. A decisão antiga de aprovar formulários e a criação de novas atribuições de avaliador são recusadas, preservando o replay dos recibos anteriores.

A função privada de migração histórica faz simulação por padrão. Na aplicação, exige uma lista explícita. A conclusão legada requer data de conclusão, versão publicada imutável, respostas obrigatórias válidas e nenhuma correção pendente. O diário registra a mudança de regra e deixa as respostas e os dados da aprovação anterior disponíveis. Rascunhos, correções, reprovações e versões que não puderem ser verificadas continuam sujeitos à avaliação.

Para eventual reversão, manter o diário e os estados originais auditáveis. Qualquer devolução de estado deve usar os IDs previamente validados e as versões atuais, pois formulários já concluídos podem ter liberado atividades ou atualizado equipamentos. A reconciliação precisa incluir os efeitos correspondentes.

## Resultado das consultas de 03/12/2026

| Tópico | Resultado |
|---|---|
| EM-010 | 10 projetos confirmados pela origem e 4 aguardando validação. Na homologação local, as consultas Web e Mobile foram de 10 para 0. O indicador passou de 37 para 27. O backup restaurou os 10 projetos. |
| EM-013 | 3.072 registros em análise. Desses, 3.044 estão sem preenchimento registrado ou sem data de conclusão, e 28 têm data e preenchimento registrados, com versão histórica ainda sem verificação. Há 4 registros com correção pendente e 185 aprovados historicamente. A análise prévia não identificou registros elegíveis à transição automática. |

## Código e interfaces

| Tópico | Arquivos e contratos principais |
|---|---|
| EM-010 | A consulta `scripts/em_010_project_inventory.sql` e a simulação `tests/em_010_demo_cleanup.sql` usam o mecanismo de exclusão já oferecido por `rm_web_mutate_v1`. |
| EM-011 | `project-equipment-editor.tsx`, `project-equipment-panel.tsx`, `server/web/data.ts`, `project-actions.ts` e a migração 236. O editor usa a ação `saveProjectEquipment` e o cadastro de equipamento existente. |
| EM-012 | `mobile/app/projetos.tsx`, `project-cache.ts`, `project-cache-store.ts`, o contrato compartilhado `project-cell-status-filter.ts` e a migração 235. A API `/api/mobile/projetos` recebe os status selecionados e entrega os rótulos oficiais na consulta nativa. |
| EM-013 | Migrações 237–239 e a validação comum `validate_form_answers`. Foram retiradas as ações de aprovar e designar avaliador de formulários no portal. O envio operacional, a confirmação do Mobile e `/api/mobile/projetos/formularios-respondidos` passam a reconhecer o estado Concluído. O contrato de correção usa a mesma autorização e valida o conjunto de respostas antes de fechar o registro. |

A validação executou a compilação Web, a exportação do pacote Android, 827 testes Web e 200 Mobile, além do ensaio SQL das migrações e dos testes de exclusão, cache, edição concorrente, etapas e conclusão de formulários. As imagens usam dados de ensaio. A tela em resolução de tablet usa um navegador com os componentes adaptados para o ensaio. O teste no tablet físico e a validação com o acervo privado original ainda estão pendentes.
