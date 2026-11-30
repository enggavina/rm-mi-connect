# EM Operacional Web

O acesso em `/operacao` atende o operador no navegador pelo mesmo serviço Railway do EM. O operador pode entrar, consultar suas células, abrir os projetos liberados e preencher e enviar as inspeções vinculadas a cada alocação da sua oficina ativa.

## Identidade e oficina

O login segue as duas telas do Android. Primeiro, entre com o e-mail e a senha do dispositivo. Depois, informe a matrícula e a palavra-chave do operador. Supabase Auth valida o dispositivo, e o RPC de identificação do aplicativo valida o operador. Entre as telas, o navegador guarda um cookie cifrado, `HttpOnly`, limitado a `/operacao/login` e válido por até cinco minutos. **Trocar conta do dispositivo** cancela essa etapa e volta à primeira tela.

A identificação do operador e a confirmação da oficina em Acessos dão início à sessão da operação. O cookie da sessão é cifrado, `HttpOnly` e limitado a `/operacao`. A sessão dura até uma hora e respeita as expirações do JWT e da delegação. Dispositivos com MFA configurado precisam satisfazer esse controle para entrar.

A cada consulta, o servidor revalida a sessão e confirma a oficina em Acessos pelo par verificado. Na Central, cadastrar o **UUID do usuário em Supabase Auth** como identidade `device` e o **UUID do operador em `rm_users`** como identidade `operator`. Ambos devem estar vinculados à mesma oficina ativa. O EM usa o vínculo confirmado e orienta a regularização quando ele está ausente, revogado ou divergente.

A migração `061` acrescenta consultas exclusivas do servidor. O banco revalida a sessão, a delegação e o contexto recente do Acessos. A lista combina as células permitidas ao operador com a propriedade da oficina. A lista de projetos também exige projeto da mesma oficina, alocação visível e ativa e projeto até a entrega. O detalhe verifica se o projeto pertence à célula autorizada e mostra apenas os modelos ativos da própria oficina. Registros alheios e sem classificação são omitidos. A paginação ocorre no banco. As respostas e páginas de acesso usam `no-store`.

## Validação pela conta Microsoft

A conta corporativa `softdev05@mielectric.com.br` pode entrar pelo [portal do EM](https://em-web-production.up.railway.app/login) e abrir **Validar EM Operacional** no painel. A página de validação usa a mesma interface de consulta da operação. O servidor verifica a sessão Microsoft, o vínculo corporativo e as capacidades do EM. A Central confirma a BMA em cada consulta, e a migração `062` aplica as permissões de célula já cadastradas para o operador associado. As consultas usam uma confirmação do servidor de uso único com os filtros exatos.

Esse acesso cobre a consulta de células, projetos ativos e modelos de formulário na BMA. A remoção de permissões de célula, a revogação do vínculo ou a mudança de oficina em Acessos altera o resultado das próximas consultas. A entrada por senha do dispositivo continua atendendo o fluxo do operador.

## Projetos da célula

Escolha uma célula autorizada para abrir os projetos alocados. A busca atualiza a lista enquanto você digita a OS, o cliente ou o equipamento. Em **Status**, busque e selecione uma opção para aplicar o filtro imediatamente. **Cancelar** mantém a seleção anterior. **Limpar filtros** volta à lista completa da célula. Também é possível abrir um projeto pela câmera ou digitando o código da etiqueta EM.

## Consulta de formulários

No detalhe do projeto, abra **Formulários**. A busca encontra modelos vinculados e registros enviados pela descrição, pelo modelo ou pelo código do registro. **Abrir preenchimento** fica disponível em modelos ativos, quando a alocação permite edição. Os subtítulos do formulário começam recolhidos.

Selecione **Peritagem** para ver os modelos e registros ligados ao projeto na célula de peritagem selecionada. O preenchimento, a consulta e as correções retornam ao catálogo de peritagem. Use **Todos os formulários** para voltar à lista geral da célula.

A migração `063` acrescenta a consulta do modelo pelo caminho completo de célula, projeto e formulário nos dois acessos. O servidor consulta a oficina e o banco exige que o modelo esteja ativo e vinculado à alocação acessível. A confirmação de uso único da validação Microsoft inclui o identificador do formulário. A validação Microsoft é somente leitura.

## Registros enviados e revisões

Selecione **Visualizar respostas** para abrir as respostas enviadas, com os enunciados arquivados, fotos e assinaturas. A abertura de cada imagem confirma o acesso ao projeto, à célula e ao registro. Os registros importados sem vínculo com uma pergunta atual continuam disponíveis para consulta.

Use **Corrigir revisão** ou **Corrigir esta questão** nas respostas sinalizadas pela engenharia. O editor permite corrigir os campos e substituir as fotos ou assinaturas solicitadas. Em pares de fotos, é possível substituir uma posição e manter a foto original da outra posição. Após **Enviar correções**, a tela mostra o protocolo validado pelo servidor. Se ainda houver respostas sinalizadas, o registro permanece em revisão. Quando todas forem corrigidas, ele volta para análise.

Se o recibo atrasar, mantenha a tela aberta e toque em **Tentar o mesmo envio**. O servidor confirma o mesmo protocolo com a autoria do operador e o registro da oficina de origem.

## Envio de inspeção por oficina

Abra os subtítulos na ordem do modelo e use **Recolher seção** durante a rolagem. O editor aceita texto curto e longo, observação, número, data e hora, intervalos, seleções simples e múltiplas, clientes, colaboradores, fotos, pares de antes e depois e assinatura. As fotos podem ser capturadas pela câmera ou selecionadas do aparelho. Para assinar, desenhe no campo com o dedo ou o ponteiro. Use **Não se aplica** em uma questão ou **Preencher N/A nas questões vazias** para aplicar a opção aos campos sem resposta.

Toque em **Enviar formulário**. O navegador prepara o registro, envia cada arquivo à área privada da oficina e aguarda a confirmação do banco. Após confirmação, exibe o código do registro, disponível em **Formulários e aprovações** com status **Em análise**.

Se a confirmação atrasar ou a conexão cair, mantenha a página aberta e selecione **Tentar o mesmo envio**. O navegador retoma os arquivos ainda pendentes e repete os valores e o protocolo da primeira tentativa. O servidor vincula a preparação ao operador, dispositivo, oficina, célula, projeto e modelo. O banco revalida o acesso e usa as mesmas transações de inspeção e de revisão do Android. O envio web aparece no histórico do projeto com autoria operacional e origem web.

## Recebimento de equipamento

No **Menu do operador**, abra **Recebimento de equipamento**. Em **Recebimento com OS**, procure pelo número ou leia a etiqueta EM e selecione o projeto autorizado. Em **Recebimento sem OS**, selecione o cliente e informe a chegada. Inclua os dados da nota fiscal, o arquivo, a descrição, a condição da placa do motor e as eventualidades conforme o equipamento.

Na etapa **Fotos**, registre pelo menos uma imagem pela câmera ou pelo seletor do aparelho. Use os títulos cadastrados e acrescente um comentário quando necessário. Em **Conferência**, valide os dados e selecione **Solicitar abertura**. O recebimento aparece no portal após o banco confirmar a abertura. A tela confirma a conclusão depois de receber o comprovante dos anexos.

**Salvar rascunho** guarda a versão conferida no banco para retomada pela mesma identidade. Se a confirmação atrasar após solicitar a abertura, mantenha a aba aberta e use **Tentar a mesma operação** para continuar com o protocolo original.

## Apontamentos de execução

Abra **Células → Projetos → Apontamentos de execução**. As ações disponíveis seguem a situação confirmada da etapa e do operador. Ao pausar, escolha um motivo. Em **Outro motivo**, descreva o que aconteceu na observação. Ao encerrar, os minutos trabalhados são opcionais e declarados pelo operador.

Confira os dados e toque em **Confirmar registro**. Se a confirmação atrasar, mantenha a página aberta e toque em **Confirmar com o mesmo protocolo**. A retentativa preserva a ação, o horário e os dados da primeira tentativa. O recibo informa se a ação foi confirmada ou recebida para revisão. O histórico e a situação da etapa são consultados novamente após o recibo.

O portal administrativo mostra os registros da oficina de origem em **Planejamento → Apontamentos da oficina**. O navegador e o Android consultam a mesma projeção e gravam na mesma transação de execução. O servidor revalida a identidade, a autorização da célula e a oficina em cada consulta e tentativa.

## Aprovações de etapas

O cartão **Aprovações de etapas** no detalhe do projeto mostra as decisões aprovadas e as que aguardam decisão. Abra o cartão para consultar o destino, as ações disponíveis e o histórico com data e autoria. **Liberar** aparece nas etapas de liberação. **Retornar** e **Aprovar** dependem da configuração de retorno, do status atual da célula e da autorização do operador.

Selecione a ação e toque em **Confirmar decisão**. Ao retornar, informe o motivo na observação. A decisão é confirmada pelo servidor e entra no histórico da oficina. Em caso de interrupção, mantenha a página aberta e toque em **Tentar o mesmo envio**. A retentativa mantém o protocolo e os dados confirmados. Se a última decisão retirar a etapa da lista de projetos ativos, a página continua exibindo o histórico para os operadores autorizados na célula.

## Validação e piloto

A suíte `rm-mobile-supabase/tests/online_operation_reads.sql` usa BMA, BRJ e BBH em banco descartável. Verifica acessos recíprocos, vínculos de célula, registros não classificados, contexto inválido, revogação e execução restrita ao servidor. As três oficinas têm identidades e registros próprios no teste. Em 26/11/2026, Acessos confirmou em produção o vínculo da conta Digital e do operador Igor Nascimento, matrícula `05`, à BMA ativa. Para homologar o envio, configurar a palavra-chave do operador, abrir um modelo compatível e conferir o registro em Formulários e aprovações.

A matriz de quatro oficinas conferiu o envio e a fila de revisão antes e depois da restauração. A liberação real de BRJ ou BBH ainda depende dos vínculos e do aceite do piloto. [Procedimento de ativação](sso.md#ativação-suspensão-e-retomada-de-uma-oficina).
