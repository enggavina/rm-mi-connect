# Homologação do EM · Visibilidade no Mobile, etapas e unidades

O pacote foi implementado em uma ramificação da entrega local EM-010 a EM-013. A auditoria consultou o Supabase do EM em modo somente leitura. Os ensaios usaram um banco PostgreSQL isolado. A publicação depende da autorização explícita prevista na solicitação.

## Projetos · Visibilidade no Mobile

O catálogo operacional usa `rm_celulas_projeto.projeto_id`, `celula_id`, `visibilidade`, `retirada` e `status`. A disponibilidade é definida por alocação. A alocação retirada é indisponível. O Mobile também permite consultar alocações finalizadas com a flag de visibilidade desligada. A consulta do filtro indica disponibilidade para operadores com acesso à célula. A seleção padrão de status do tablet continua determinando quais projetos aparecem inicialmente.

A ativação e a ocultação vêm da gestão de disponibilidade das alocações e das transições do roteiro. A migração 240 acrescenta apenas consultas. A classificação usa as células da oficina autenticada, ou a célula escolhida. A opção **Visível no Mobile** inclui projetos com pelo menos uma alocação consultável. A coluna identifica separadamente os projetos visíveis em algumas células. **Oculto no Mobile** exige configuração conhecida sem alocação consultável. Projetos sem configuração entram na consulta **Todos**.

`desktop/src/app/(portal)/projetos/page.tsx` mantém as escolhas na URL e na paginação. `desktop/src/server/web/data.ts` manda os filtros ao PostgreSQL. A pesquisa inclui número, nome e equipamento. Tipo de equipamento, cliente, status PCP, célula, período de recebimento e data limite combinam com a visibilidade. O período usa a chegada do equipamento e, na ausência dela, a data de criação. As datas seguem o calendário de São Paulo. A ordenação permite última atualização, número e prazo, com desempate estável. Não foi encontrada uma função de filtros personalizados salvos na listagem de projetos da base entregue.

## Etapas · Conferência de origem e destino

O backend resolve a decisão de uma etapa no registro do roteiro concreto do projeto, em `rm_aprovacoes_etapas`, ligado à alocação em `rm_celulas_projeto`. Ele também verifica se existem aprovações bloqueadoras para a mesma célula. Cada decisão do contrato vigente pode movimentar para uma célula. As ramificações são decisões distintas. A interface aceita uma lista de destinos na projeção, e a prévia atual lista os destinos efetivos da decisão escolhida. A liberação terminal e a aprovação do retorno sem movimentação têm mensagens próprias.

A migração 241 acrescenta a projeção de movimentação ao Web Administrativo, ao Web Operacional e ao cache do aplicativo. As três interfaces reutilizam a confirmação existente e exibem projeto, equipamento, etapa, tipo, origem e destino. O Web Operacional vincula a versão à sua prova de autorização. O Web Administrativo e o Android enviam a versão confirmada no protocolo. Dentro da transação de movimentação, o backend recalcula a projeção com o projeto e as alocações bloqueados e rejeita uma confirmação desatualizada. A regra existente de autorização, a justificativa de retorno e a lógica de movimento continuam em vigor.

Os registros novos de `rm_logs_aprovacao` guardam a etapa, origem, destinos efetivos, tipo de decisão e justificativa junto do autor e da data já existentes. Os registros anteriores conservaram sua forma original. O aplicativo preserva o protocolo de uma decisão desatualizada na fila e oferece nova conferência. Protocolos antigos preparados antes deste recurso continuam compatíveis.

Arquivos centrais, além da migração 241: `stage-approval-decision.tsx`, `stage-movement-confirmation.tsx`, `operation-stage-approvals.tsx`, `server/operation/stage-approvals.ts`, `server/operation/session.ts`, `mobile/app/aprovacao.tsx` e `mobile/src/core/service.ts`.

## Formulários · Unidades de medida

A auditoria de 03/12/2026 usou `rm_option_sets` para conferir os 20 códigos de `dimensoes`. O Display está em `bubble_display`; os campos `rm_questoes.dimensoes` e `rm_respostas.dimensoes` guardam códigos, não os símbolos. Foram consultados também os campos de unidade dos rascunhos de modelos. A tabela completa mencionada no anexo não estava no texto recebido. Os 20 códigos e símbolos usados no pacote vêm do catálogo existente do EM e conferem com os exemplos recebidos.

| Métrica no Supabase do EM | Resultado |
|---|---:|
| Formulários com preenchimento, respostas ou estado histórico de conclusão/revisão | 3.261 |
| Questões dos modelos e das versões | 4.351 |
| Questões com unidade | 1.268 |
| Perguntas de rascunhos de modelo | 37 |
| Perguntas de rascunhos com unidade | 17 |
| Respostas analisadas | 220.802 |
| Respostas com unidade | 63.635 |
| Unidades armazenadas sem correspondência no catálogo | 0 |
| Registros históricos alterados pela auditoria | 0 |

Algumas telas exibiam o código interno formatado como texto. `shared/measurement-units.ts` resolve o Display na apresentação e preserva a Legenda nos seletores. A prévia Web, a revisão, as telas do Web Operacional e os componentes Mobile de preenchimento e histórico usam a mesma regra. Os relatórios e o importador Excel de modelos reconhecem símbolos e legendas inequívocas. Valores desconhecidos preservam a informação original e continuam sujeitos às validações de importação. A comparação de símbolos preserva letras maiúsculas e minúsculas.

O ajuste é de apresentação. Permanecem intactos os dados originais das respostas, snapshots, assinaturas, anexos, datas, valores dos equipamentos e documentos emitidos. A correção não chama o fluxo de atualização cadastral do EM-005. Nenhuma migração de dados de unidades foi necessária no conjunto auditado. O script `rm-mobile-supabase/scripts/em_audit_measurement_units.sql` é a simulação em modo somente leitura e pode ser repetido.

## Validação e recuperação

A compilação Web, a exportação Android, 829 testes Web e 200 Mobile passaram. Os testes SQL passaram em um banco reconstruído com as migrações 240 e 241 e incluíram escopo entre oficinas, filtro combinado, pesquisa, ordenação, paginação, estados mistos, registro histórico, avanço, retorno, decisão final e rejeição de confirmação obsoleta. Os testes de navegador usaram os componentes do portal com transporte simulado e dados de homologação. Falta o aceite em um tablet físico.

Para reverter a apresentação das unidades, basta voltar à versão anterior da aplicação. Em eventual reversão do pacote, o histórico novo deve ser preservado. A reversão dos contratos de filtro e confirmação requer restaurar as definições anteriores em nova migração, com as versões Web e Android coordenadas. Não é preciso alterar os valores armazenados dos formulários.
