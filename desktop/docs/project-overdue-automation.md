# EM-002 — Projetos com prazo vencido

## Regra aplicada

O Status PCP geral fica em `rm_projetos.status_pcp`. A etapa comercial usa `rm_projetos.status` e cada alocação usa `rm_celulas_projeto.status`. A migração 228 acrescenta Pendente, Para execução e Atrasado ao catálogo PCP, com as chaves estáveis `pendente`, `para_execu__o` e `atrasado`. O cadastro, os filtros e o Gêmeo Digital passam a reconhecer as três opções. Uma ampliação do catálogo na EM-004 pode reaproveitar essas chaves.

O prazo é `rm_projetos.data_contratual`, a data usada como compromisso do projeto no Gêmeo Digital. A comparação usa a meia-noite do dia atual em `America/Sao_Paulo`. Prazos anteriores a esse instante entram na rotina. Datas ausentes, infinitas ou do próprio dia e projetos com entrega real ficam fora dela. Datas previstas e renegociadas continuam como campos de planejamento.

## Execução e histórico

O worker Railway existente consulta `rm_process_project_overdue_v1()`. A função calcula a janela a partir do relógio do PostgreSQL. A primeira execução de cada dia ocorre a partir das 00h05 de São Paulo, no próximo ciclo do worker. Uma indisponibilidade nesse horário permite a execução mais tarde no mesmo dia. O ambiente atual usa um ciclo de 15 segundos por padrão.

O banco processa até 200 projetos por lote. A trava por transação serializa os workers e as linhas bloqueadas por uma edição são reavaliadas no próximo lote. O processamento altera o projeto e grava o evento na mesma transação. Repetições no mesmo dia respeitam o recibo diário e a chave de projeto por dia. Uma mudança manual depois de completar o processamento volta a ser elegível na janela do dia seguinte. Alterar a data contratual de um projeto Atrasado não muda seu status automaticamente.

O histórico aparece em **Projetos → Histórico → Histórico operacional**, com valor anterior e novo, data e hora do servidor, prazo contratual e autoria **Automação do sistema**. O evento conserva a oficina em que ocorreu. O histórico das células segue sua consulta própria.

## Ativação após autorização

1. Aplicar `245_rm_project_pcp_overdue_statuses.sql` e `246_rm_project_overdue_automation.sql` em transações separadas, nessa ordem. A 245 amplia o catálogo PCP. A 246 instala a função e as tabelas privadas e não agenda chamada no banco.
2. Publicar o portal e a imagem do worker do EM, usando o serviço Railway `em-receiving-mail` e o `Dockerfile.worker` já adotados. O comando do worker continua `node --import tsx src/server/bridge/worker.ts`.
3. No worker, manter o `SUPABASE_URL` e a credencial de serviço do Supabase do EM já configurados. Manter `EM_RECEIVING_MAIL_ONLY=true` e a saída da ponte Bubble desativada.
4. Após a autorização de execução, definir `EM_PROJECT_OVERDUE_ENABLED=true` no worker. O padrão no arquivo de exemplo é `false`. Se o horário agendado já tiver passado, o primeiro ciclo habilitado processa o dia corrente.
5. Conferir `project_overdue_cycle` com o dia, estado, itens atualizados no lote, total diário e próximo horário. A tabela `rm_private.project_overdue_runs` registra início, conclusão, total e lotes. `project_overdue_failure` indica falha, registra código e agenda retentativa após 60 segundos. Configure o alerta do serviço para falhas repetidas conforme a operação existente.

Para suspender execuções futuras, voltar `EM_PROJECT_OVERDUE_ENABLED` para `false`. Os eventos já gravados ficam disponíveis para auditoria.

## Verificação local

Em PostgreSQL descartável, aplicar o bootstrap de testes e todas as migrações em ordem. Executar `rm-mobile-supabase/tests/project_overdue_automation.sql` e `python rm-mobile-supabase/tests/project_overdue_concurrency.py <porta-local>`. O teste Python usa a base descartável `postgres` sem projetos e abre duas conexões.

Em `desktop`, executar `npm run typecheck` e `npm test`. Os testes do worker usam respostas simuladas, relógio controlado e verificação dos logs. Os testes do histórico e do Gêmeo Digital conferem o escopo da oficina e o uso dos novos status.

Na validação local de 03/12/2026, as 181 migrações foram aplicadas em PostgreSQL descartável. Passaram os testes de elegibilidade, virada do dia, lote, nova execução, isolamento da auditoria, concorrência e rollback. As suítes existentes de auditoria do projeto e do Gêmeo Digital também passaram. O worker real, ligado ao banco local por HTTP em loopback, fez zero chamadas com o recurso desativado. Com o recurso habilitado, mudou um projeto e preservou um único evento após reinício. O Web passou na verificação TypeScript e em 826 testes. A execução em produção aguarda autorização.
