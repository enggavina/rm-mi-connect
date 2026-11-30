# Paridade online do EM Operacional

Referência inicial no Android é o APK 1.2.39, código 42. Compare as telas de `mobile/app` com as rotas de `desktop/src/app/operacao`. A comparação inclui celular e tablet, permissões e confirmações pelo servidor. Cache local, fila offline e instalação de APK são recursos do Android.

Cada linha é um cenário de aceite. Conte como concluído somente depois dos testes de interface e comportamento e da confirmação da entrega em produção. Identidades e dados de teste ficam no ambiente isolado.

| ID | Fluxo Android | Lacuna inicial em /operacao | Caminho web e aceite |
| --- | --- | --- | --- |
| 01 | Login do dispositivo (`login.tsx`) | Login publicado com interface própria do portal | `login` · marca, campos, erro, carregamento e transição para identificação |
| 02 | Identificação do operador (`identify.tsx`) | Interface própria e rótulos diferentes | `login/operador` · matrícula, palavra-chave, retorno à conta do dispositivo e oficina confirmada por Acessos |
| 03 | Menu e troca de operador (`celula.tsx`, `Screen`) | Saída exige novo login de dispositivo | `trocar-operador` · escolher outro operador com a mesma sessão válida do tablet e revalidar os vínculos |
| 04 | Células autorizadas (`celula.tsx`) | Listagem com cartões do portal | `page.tsx` · apresentação Android e seleção de célula autorizada, com aviso quando a lista estiver vazia |
| 05 | Projetos alocados (`projetos.tsx`) | Listagem paginada com cartão reduzido | `celulas/[cellId]` · mostrar cliente, equipamento, status e prazo e navegar pelo resultado paginado |
| 06 | Busca e status (`projetos.tsx`) | Lista sem pesquisa e filtros | Lista da célula · pesquisar OS, cliente ou equipamento e filtrar status, inclusive aprovações pendentes |
| 07 | Abrir projeto por QR (`projetos.tsx`) | Ausente | Lista da célula · usar câmera ou digitar código e exigir projeto elegível nesta célula |
| 08 | Foto frontal e histórico (`projetos.tsx`) | Ausentes no cartão | Cartão da lista · ampliar foto frontal, ver histórico de aprovações e abrir comentários |
| 09 | Alterar status (`projetos.tsx`, `cell-status-action.tsx`) | Status somente leitura | `operation-cell-status.tsx` e subrota `status` · buscar as opções, cancelar, conferir os pré-requisitos, reusar o protocolo e exibir o novo status |
| 10 | Resumo e navegação (`projeto.tsx`) | Resumo básico e formulários na mesma página | `operation-project-overview.tsx` · dados da célula, progresso de fotos, revisões solicitadas e oito cartões na ordem do Android |
| 11 | Informações (`informacoes-projeto.tsx`) | Cliente e descrição | Subrota `informacoes`, `operation-project-overview.tsx` e `project-information.ts` · abrir os seis grupos com identificação, datas, dados elétricos, construção e execução por célula |
| 12 | Apontamentos (`execucao.tsx`) | Ausentes | Subrota `execucao/[allocationId]`, `operation-execution.tsx` e `project-execution.ts` · iniciar, pausar, retomar e encerrar, com histórico, recibo e regras de concorrência |
| 13 | Lista de formulários (`formularios.tsx`) | Modelos vinculados consultáveis no resumo | Subrota `formularios` e `operation-form-catalog.tsx` · pesquisar modelos e registros, mostrar status, revisão solicitada e modelo ativo |
| 14 | Texto e seleções (`registro-form.tsx`) | Parte dos controles e visual diferentes | Editor · texto curto/longo, número, datas, opções simples/múltiplas, seções recolhidas e recolhimento durante a rolagem |
| 15 | Evidências e N/A (`registro-form.tsx`) | Alguns tipos disponíveis somente no Android | Editor · foto, antes/depois, assinatura e N/A conforme regra da pergunta, com envio protegido |
| 16 | Enviar e confirmar (`registro-form.tsx`, `confirmacao.tsx`) | Envio com subconjunto de tipos | Editor e confirmação · todos os tipos, obrigatoriedade, código, protocolo reutilizável e registro no portal |
| 17 | Consultar e corrigir resposta (`revisao-form.tsx`) | Ausente | Subrota `formularios/registros/[recordId]` · consultar respostas e mídias anteriores e corrigir questões marcadas, incluindo fotos e assinaturas, com confirmação e autoria. |
| 18 | Peritagem (`peritagem.tsx`) | Ausente | `formularios?tipo=peritagem` · listar os modelos e registros da alocação de peritagem, preencher, corrigir e retornar ao catálogo |
| 19 | Galeria (`galeria.tsx`) | Ausente | Subrota `galeria`, `operation-project-library.tsx` e `project-library.ts` · paginar, filtrar e ampliar fotos registradas da OS autorizada com as legendas e os metadados |
| 20 | Foto obrigatória (`registro-fotos.tsx`, `photo-editor.tsx`) | Ausente | Subrota `registro-fotos`, aba Obrigatórias · escolher o item com título cadastrado, capturar ou selecionar a imagem, enviar e atualizar o progresso confirmado |
| 21 | Foto complementar (`registro-fotos.tsx`, `photo-editor.tsx`) | Ausente | Subrota `registro-fotos`, aba Complementares · registrar com título livre, mídia e comentário opcional e conferir o item obrigatório pendente |
| 22 | Aprovações de etapa (`aprovacao.tsx`) | Ausentes | Subrota `aprovacao` e `operation-stage-approvals.tsx` · escolher ações pelo estado e pela autorização, justificar retorno, confirmar e consultar o histórico |
| 23 | Documentos (`documentos.tsx`) | Ausentes | Subrota `documentos`, `operation-library-controls.tsx` e `project-library.ts` · buscar anexos, nota fiscal, proposta e relatórios e abrir os arquivos autorizados |
| 24 | Comentários (`comentarios.tsx`) | Ausentes | Subrota e atalho do cartão · comentar, mostrar protocolo e conferir persistência, autor e leitura por outro operador autorizado |
| 25 | Recebimento associado a uma OS (`recebimento.tsx` preserva o projeto dos rascunhos que já têm vínculo) | Ausente | `/operacao/recebimento` · localizar uma OS autorizada por número ou etiqueta, preencher as etapas, anexar e confirmar no projeto existente |
| 26 | Recebimento sem OS (`recebimento.tsx`) | Ausente | `/operacao/recebimento` · solicitar abertura, conferir o registro em Recebimentos e concluir os anexos com o mesmo protocolo |
| 27 | Isolamento e confirmações (`confirmacao.tsx`, catálogos e operações) | Rotas atuais conferidas em piloto, novos fluxos precisam de aceite | Em duas oficinas, testar os mesmos fluxos no Android e web, recusar acessos cruzados e verificar a visão administrativa e os reenvios |

## Primeira entrega de interface e acesso

O cabeçalho, os campos, os botões e as dimensões dos cartões de `/operacao` seguem o APK de referência. A troca de operador encerra o acesso do navegador à área de trabalho e reaproveita a sessão válida do dispositivo para a identificação. A entrada do novo operador consulta novamente Acessos e as permissões da célula. O estado intermediário expira após cinco minutos ou junto com a sessão do dispositivo.

**Validação do pacote** em Chromium com 390 e 800 pixels. Os cenários 01 a 03 passaram com duas oficinas simuladas, incluindo credenciais inválidas e carregamento, troca por outra matrícula e recusa de acesso à célula anterior. A regressão abriu o projeto e o formulário vinculado, recusou a OS da outra oficina e confirmou reenvio do mesmo protocolo nas duas oficinas simuladas. As duas telas de entrada foram comparadas com o APK 1.2.39/código 42 no emulador. A validação no navegador usou respostas simuladas de Auth, RPC e Acessos.

A lista de células, a lista de projetos e as subrotas de informações e formulários receberam o novo layout. Os cenários 04, 05, 10, 11 e 13 ainda exigem os campos e ações da matriz. A projeção usada pelo Android para catálogo e seções de projeto já está na migração 138 e nas funções de `src/server/operation/project-cache.ts` e `src/server/operation/session.ts`. Ela fornece o caminho para a pesquisa, os cartões de projeto e os documentos com escopo de oficina.

Em 30/11/2026, o commit `d2e36b6bd3153e9b4f62b0b695036f9eb9c40567` ficou em produção na implantação Railway `15ea3d1a-5088-4ecc-980d-ffa55b7add51` com estado `SUCCESS`. Passaram 742 testes web, o CI web e Android e sete verificações do navegador isolado. Nove verificações públicas em produção confirmaram as telas iniciais, a exigência de sessão nas novas subrotas, a proteção da troca de operador e a saúde do serviço. A conferência autenticada com dados reais e o roteiro completo nas duas oficinas fazem parte das próximas entregas. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46422790344)

Ao fim da primeira entrega, **3 de 27 cenários (11,1%)** estavam concluídos, referentes à entrada nas duas etapas e à troca de operador.

## Catálogo de células, lista de projetos e QR

Os cenários **04 a 07** foram publicados em 30/11/2026 no commit `81988d722a14f2af44d5751e774e3a9cc0f51e79`, implantação Railway `b26ea6b6-3b88-4de5-88ed-aa99d1e66d99` com estado `SUCCESS`. O navegador usa as consultas do Android para os códigos e ordenação de células e para a lista paginada de projetos. Os cartões mostram cliente, equipamento, status, prazo, bloqueio e contadores de aprovação. A tela aplica a busca e o status ao tocar em **Buscar**. A câmera fica autorizada na lista da célula. O leitor interpreta a etiqueta EM e o servidor confere novamente o projeto na alocação autorizada. A mesma conferência vale para o código digitado. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46432333117)

A regressão passou em PostgreSQL isolado e no CI web e Android, com 745 testes web. No Chromium, 12 verificações com duas oficinas simuladas cobriram as dimensões de celular e tablet, célula vazia, paginação, busca, status, QR via câmera simulada, digitação após recusa de câmera e recusas cruzadas. Seis verificações públicas em produção confirmaram a saúde, os limites da permissão de câmera e a exigência de sessão. A homologação autenticada com dados e câmera reais faz parte do roteiro integral. Arquivos principais em `src/app/operacao/operation-project-list.tsx`, `src/app/operacao/operation-project-qr.tsx`, `src/server/operation/browser-catalog.ts` e `src/server/operation/session.ts`.

Ao fim da entrega do catálogo, **7 de 27 cenários (25,9%)** estavam publicados.

## Foto frontal, histórico e comentários

Os cenários **08 e 24** foram publicados em 30/11/2026 no commit `dc08f1bdc6f9cf8045965ebb4bdc25a37360f21d`, implantação Railway `df8b789b-32f6-426c-b51e-f85c0f50b980` com estado `SUCCESS`. O cartão abre a foto frontal em tamanho original, consulta o histórico de aprovações da célula sob demanda e oferece atalho para os comentários. A foto passa pela autorização de projeto e célula e pelo assinador usado no Android. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46435838217)

O formulário de comentários usa a identidade da sessão e o protocolo do Android. A interface exibe a confirmação do servidor e, se a resposta se perder, reenvia o mesmo texto com o mesmo protocolo enquanto a página permanece aberta. O PostgreSQL isolado confirmou uma única gravação em cada uma das duas oficinas, com a autoria original e leitura no dossiê administrativo da oficina. O Chromium passou em 17 verificações com duas oficinas simuladas, incluindo a foto em tamanho original, as recusas cruzadas e o acesso de um segundo operador autorizado ao comentário. Passaram 748 testes web, o CI web e Android e nove verificações públicas em produção. As verificações autenticadas com dados reais continuam no roteiro integral.

Ao fim da entrega de foto, histórico e comentários, **9 de 27 cenários (33,3%)** estavam publicados.

## Alteração de status da célula

O cenário **09** foi publicado em 30/11/2026 no commit `75d7ce9e714a1c332e21537e4e0bf1520f840523`, implantação Railway `5d5c4732-7cbd-4168-a181-c715b9f26719` com estado `SUCCESS`. No cartão do projeto, o ícone de edição abre a tela de status. A seleção em tela cheia oferece as doze opções do Android, busca e cancelamento. Ao escolher **Finalizado**, a tela consulta formulários e fotos obrigatórias da alocação. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46453371378)

A gravação usa o RPC do Android e só confirma após receber o comprovante da alocação, do projeto, da oficina e do operador. A tentativa mantém o protocolo enquanto a lista permanece aberta, inclusive se a finalização já tiver retirado o cartão do catálogo. A retentativa exige a permissão atual sobre a célula. Arquivos principais em `src/app/operacao/operation-cell-status.tsx`, `src/server/operation/cell-status.ts` e `src/server/operation/session.ts`.

Passaram 751 testes web, o CI web e Android, 24 verificações no Chromium em celular e tablet e dez verificações públicas em produção. O PostgreSQL isolado confirmou nas duas oficinas o bloqueio por requisitos pendentes, uma única alteração por protocolo, a autoria e a visibilidade do status no Planejamento da oficina de origem. A homologação autenticada com o APK e dados reais continua no roteiro integral.

Ao fim da entrega de status, **10 de 27 cenários (37,0%)** estavam publicados.

## Informações, galeria e documentos do projeto

Os cenários **11, 19 e 23** foram publicados em 30/11/2026 no commit `47a4d4462864882b9162244a3fe9589f10c41a1b`, implantação Railway `2a5e2ca9-0e70-463b-a90d-f7d49d74965f` com estado `SUCCESS`. A implantação combinou o Operacional Web com o piloto de relatórios que já estava em produção. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46458901448)

Informações do projeto reúne cliente e OS, prazos, identificação, dados elétricos, construção e execução. A galeria exibe fotos registradas com filtros, paginação e ampliação do original. Documentos oferece busca e abertura da nota fiscal, da proposta, dos anexos e dos relatórios disponíveis. Os arquivos abrem por uma referência do projeto e o servidor revalida a célula, a oficina e a mídia antes de autorizar a abertura.

O resumo passou a apresentar o escopo, o bloqueio da alocação e o progresso confirmado de fotos obrigatórias. Naquela entrega, ainda faltavam os atalhos para apontamentos, registro de fotos e aprovações e a contagem de revisões do cenário **10**.

Passaram **754 testes web**, o CI web e Android, **32 verificações no Chromium** em celular e tablet e **16 verificações públicas em produção**. O PostgreSQL isolado e o teste de navegador confirmaram a recusa de fotos e documentos entre duas oficinas. O teste de navegador também abriu um PDF de ensaio em nova aba. A homologação autenticada com o APK e dados reais continua no roteiro integral.

Ao fim da entrega de informações, galeria e documentos, **13 de 27 cenários (48,1%)** estavam publicados.

## Registro de fotos obrigatórias e complementares

Os cenários **20 e 21** foram publicados em 30/11/2026 no commit `c45f9fcc4478fad5685abf9315d0e85ce7a6ed65`, implantação Railway `9f09a5d0-7372-4729-be4f-0c2f0ce5bb8d` com estado `SUCCESS`. O cartão **Registrar fotos** passou a abrir as duas abas, com câmera ou seleção de arquivo, prévia e comentário opcional. Na aba obrigatória, o título vem do item cadastrado e uma nova evidência atualiza o mesmo item. Na aba complementar, o operador digita o título e cria uma evidência independente. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46465296118)

A foto é enviada ao confirmar. O protocolo vincula uma imagem à alocação, ao dispositivo, ao operador e à oficina. A mesma tentativa conserva o arquivo e os dados enquanto a página permanece aberta. A confirmação só aparece após a reserva, o armazenamento e o recibo do banco. O servidor confirma o acesso antes de receber a imagem, renova o vínculo após a leitura do arquivo e confere novamente a alocação após armazená-lo. A renovação corrigiu a recusa reproduzida quando o vínculo expirava durante o processamento. Arquivos principais em `src/app/operacao/operation-photo-registration.tsx`, `src/app/operacao/operation-photo-input.tsx` e `src/server/operation/browser-photo.ts`.

Passaram **759 testes web**, o CI web e Android, **39 verificações no Chromium** e **22 verificações públicas em produção**. O teste de navegador usou câmera simulada em tamanho de celular e seleção de arquivo em tamanho de tablet, exercitou retentativas e bloqueios e conferiu o arquivo pelo contrato HTTP do Android. O PostgreSQL isolado confirmou uma gravação por protocolo, a autoria e a consulta do recibo no portal da oficina de origem. A homologação autenticada com o APK e dados reais continua no roteiro integral.

Ao fim da entrega de fotos, **15 de 27 cenários (55,6%)** estavam publicados.

## Apontamentos de execução

O cenário **12** foi publicado em 30/11/2026 no commit `a3086cfff32670a744c4ec591b6053e2182e1e9c`, implantação Railway `46377956-fd25-4a35-ade0-969f7b0f4cca` com estado `SUCCESS`. O cartão no projeto abre o início, a pausa, a retomada e o encerramento. A pausa exige motivo e **Outro motivo** exige observação. No encerramento, o operador pode declarar os minutos trabalhados. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46469625116)

O navegador consulta a mesma projeção do Android e envia após a revisão dos dados. O protocolo e o horário se mantêm nas retentativas com a página aberta. O recibo distingue o apontamento confirmado daquele recebido para revisão. O histórico é relido após o recibo, e o operador pode abrir o trabalho que já está em andamento em outra etapa autorizada.

Passaram **760 testes web**, o CI web e Android, **48 verificações no Chromium** em 390 e 800 pixels e **28 verificações públicas em produção**. O PostgreSQL isolado confirmou as quatro transições, retentativas e autoria nas duas oficinas simuladas. Também verificou o histórico na projeção do portal, a recusa cruzada de consultas e gravações e o encaminhamento de uma ação recebida fora de ordem para revisão. A comparação autenticada lado a lado com o APK e o portal faz parte da homologação integral do cenário **27**.

Ao fim da entrega de apontamentos, **16 de 27 cenários (59,3%)** estavam publicados.

## Aprovações de etapas e resumo do projeto

Os cenários **10 e 22** foram publicados em 30/11/2026 pela migração **146** do Supabase e pelo commit `60a99053fc0849d6e435eba6ae5ac3e767643d36`, implantação Railway `4f60896e-b4d9-4410-bb16-44216c454050` com estado `SUCCESS`. O resumo tem os oito cartões na ordem do Android, com contagens de aprovadas, pendentes e revisões solicitadas. O servidor calcula o total de revisões na alocação sem carregar as respostas. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46473809307)

A página de aprovação apresenta a célula de origem, o destino, as ações válidas e o histórico. O retorno exige observação. As ações dependem do estado da etapa e da autorização do operador. A gravação usa o mesmo contrato transacional do Android, com confirmação de autoria e oficina. Se a última decisão retirar a etapa da lista ativa, a consulta do histórico continua disponível aos operadores autorizados e a retentativa idêntica retorna a decisão original.

Passaram **760 testes web**, o CI web e Android, **56 verificações no Chromium** em 390 e 800 pixels e **33 verificações públicas em produção**. O PostgreSQL isolado confirmou as três decisões, a autoria e a recusa de consultas e gravações cruzadas. O ensaio verificou que uma decisão já gravada pode ser recuperada pelo mesmo protocolo e que um protocolo novo recebe recusa. A homologação autenticada com o APK e o portal continua no roteiro integral.

Ao fim da entrega de aprovações e resumo, **18 de 27 cenários (66,7%)** estavam publicados.

## Formulários e registros enviados

O cenário **13** foi publicado em 30/11/2026 no commit `5c65e3a82f5c8b59d621ce348b4acf01f9cef751`, implantação Railway `7acd9437-dfbc-4f87-9a7f-c964a4b74066` com estado `SUCCESS`. A lista separa os modelos vinculados dos registros enviados. A busca encontra o modelo, o código ou a descrição do registro. O preenchimento respeita a disponibilidade do modelo e o bloqueio da alocação. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46477556278)

A consulta preserva os enunciados e as respostas históricas. Fotos de antes e depois e assinaturas são abertas por um endereço do registro, com autorização na oficina e na célula. A correção online de texto, números, seleções, datas, horários e cadastros reaproveita a gravação e o protocolo do Android. Quando ainda há respostas sinalizadas, o registro mantém o estado **Revisar**. A edição de fotos e assinaturas segue pendente no cenário **17**.

Passaram **764 testes web**, o CI web e Android, **64 verificações no Chromium** em celular e tablet e **39 verificações públicas em produção**. O PostgreSQL isolado confirmou a autoria, o retorno para análise, a preservação dos arquivos originais e as recusas cruzadas de consulta e correção. A homologação autenticada com o APK e o portal continua no roteiro integral.

Ao fim da entrega do catálogo e da consulta de registros, **19 de 27 cenários (70,4%)** estavam publicados.

## Preenchimento e correção de formulários

Os cenários **14 a 17** foram publicados em 30/11/2026 pelo commit `6f609470cdcdffab735edece670f637f939ba559`, implantação Railway `6a464588-176d-4cca-8819-8ad5325506e1` com estado `SUCCESS`. O editor compartilhado cobre os 14 tipos de pergunta respondíveis do Android, preserva a ordem das questões e recolhe os subtítulos por padrão. O operador pode registrar fotos pela câmera ou pelo seletor do aparelho, capturar pares de antes e depois, desenhar a assinatura e indicar **Não se aplica**. Em uma correção, pode substituir a evidência marcada e preservar cada posição válida do registro anterior. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46483000619)

Cada envio começa com uma preparação vinculada à oficina, ao operador, ao dispositivo, à alocação e ao modelo. Os arquivos ficam na área privada da oficina. O navegador exibe o recibo após o banco confirmar a inspeção ou a revisão. A retentativa reaproveita os arquivos já confirmados e preserva o protocolo e o código do registro. O portal disponibiliza o registro para a oficina de origem com autoria operacional.

Passaram **768 testes web**, **192 testes do Android**, **66 verificações no Chromium** em 390 e 800 pixels e **48 verificações públicas em produção**. No banco isolado, as duas oficinas passaram pelos cenários de inspeção e revisão, com verificação da autoria, da ordem das evidências, da preservação das mídias mantidas e da recusa de retentativa com uma identidade de outra oficina.

Ao fim da entrega de preenchimento e correção, **23 de 27 cenários (85,2%)** estavam publicados.

## Peritagem

O cenário **18** foi publicado em 30/11/2026 pelo commit `14b6f7956c9a4a903e14974d66daef6ab96deb3c`, implantação Railway `1ee61d90-e35a-49d1-b395-1b939a5b4cc9` com estado `SUCCESS`. Em **Formulários → Peritagem**, o operador consulta os modelos, envia respostas e corrige registros da alocação. Ao concluir o preenchimento ou a revisão, pode voltar ao catálogo de peritagem. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46489916025)

A consulta aos metadados do Supabase identificou 26 modelos ativos ligados às cinco células de peritagem. O catálogo utiliza a alocação da célula nas oficinas existentes. No banco isolado, os registros chegaram à consulta administrativa da oficina de origem, com autoria e recibo preservados em retentativas. A outra oficina recebeu recusa na consulta.

O pacote combinado passou por **771 testes web**, **192 testes Android**, **70 verificações no Chromium** em 390 e 800 pixels e **51 verificações públicas em produção**.

Ao fim da peritagem, **24 de 27 cenários (88,9%)** estavam publicados.

## Recebimento com e sem OS

Os cenários **25 e 26** foram publicados em 30/11/2026 pelo commit `cb3c8072b0b1869d79d43905c3816c18a434da65`, implantação Railway `7a481f06-cac7-4a45-85e6-16a6e6a2921f` com estado `SUCCESS` e migração **151** no Supabase. Em **Menu do operador → Recebimento de equipamento**, escolha **com OS** para localizar um projeto autorizado por número ou etiqueta EM, ou **sem OS** para solicitar um protocolo novo. [Recebimento no EM Operacional Web](https://em-web-production.up.railway.app/operacao/recebimento) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46494573646)

O operador preenche **Cliente e projeto**, registra as **Fotos** com os títulos cadastrados e revisa os dados em **Conferência**. O navegador usa o contrato do Android para confirmar a abertura antes de enviar os anexos privados. O aviso de conclusão aguarda a confirmação da última etapa. A retentativa na mesma tela usa o protocolo e os dados originais. O rascunho salvo no banco pode ser retomado pela mesma identidade autorizada.

No banco isolado, foram executados os dois fluxos em cada uma das duas oficinas, com confirmação de projeto, autoria da foto, nota fiscal, origem e retentativas. Passaram 773 testes web, 192 testes Android, 14 verificações dos contratos do banco, 76 verificações no navegador em 390 e 800 pixels, seis verificações focadas em câmera e etiqueta e 61 verificações públicas em produção.

O progresso publicado é de **26 de 27 cenários (96,3%)**. Falta a homologação integral lado a lado com o Android e o portal administrativo em duas oficinas. O perfil Android `EM_Paridade_Online_QA` foi criado para essa rodada.

## Homologação integrada em BMA e BRJ

A rodada de 30/11/2026 executou o código da implantação `cb3c807` com PostgreSQL na migração 151 e uma compilação separada do Android 1.2.39/código 42 apontada para o mesmo ambiente isolado. O adaptador local simulou os serviços externos de identidade, Acessos e Storage. A aplicação executou seus fluxos de autenticação e autorização e os procedimentos publicados do PostgreSQL.

- No EM Operacional em 390 e 800 pixels, a conta técnica e a identidade do operador abriram as células da oficina correta. Foram confirmados comentários com autoria, leitura posterior das mensagens e abertura de fotos e PDFs da própria oficina. Os endereços de células, projetos, fotos e PDFs da outra oficina retornaram HTTP 404 nas duas direções.
- No portal, o fluxo SSO do EM com provedor de teste abriu duas sessões de gestão. Cada gestor visualizou os comentários e arquivos da sua oficina, com recusas cruzadas em projetos e nos endereços diretos de fotos e PDFs.
- Em cada oficina, foi simulada a perda da primeira confirmação após o servidor aceitar um formulário. A interface permitiu reenviar o mesmo pedido e mostrou o recibo. O PostgreSQL confirmou um único registro em cada caso, com a oficina e o operador corretos. A consulta do portal devolveu a resposta e o autor para a própria gestão e HTTP 404 para a outra oficina.
- No emulador Android, as contas técnicas BMA e BRJ concluíram a identificação do operador e abriram as respectivas células e projetos. O Android exibiu o comentário enviado pelo navegador e confirmou um novo envio ao banco em cada oficina. O gestor viu a mensagem criada no Android com a autoria correta. O PostgreSQL confirmou uma linha por comentário e o vínculo com o projeto da respectiva oficina.

### Recebimento e registro de fotos

- No navegador, BMA e BRJ concluíram os recebimentos com e sem OS com uma vista frontal e um PDF de nota fiscal. A primeira resposta de conclusão foi descartada depois de a transação ser aceita. A retentativa retornou o mesmo protocolo e os mesmos identificadores, com uma única gravação por protocolo e sem retransmitir os arquivos.
- Na BRJ, o envio do primeiro anexo web foi retido para conferir Recebimentos. A gestão da BRJ encontrou o projeto antes de o arquivo ser transmitido. A mesma consulta na BMA não exibiu o registro.
- A tela de início do Android 1.2.39 abre um recebimento novo sem OS. Para receber em uma OS existente, o ensaio iniciou o rascunho pelo navegador e retomou o mesmo rascunho no Android. Em BMA e BRJ, o Android concluiu os dois caminhos com foto e PDF. Nos rascunhos compartilhados, o banco confirmou o mesmo projeto e protocolo. Nos recebimentos iniciados sem OS, o banco confirmou a abertura de novos projetos nas respectivas oficinas.
- A gestão encontrou os oito recebimentos nas respectivas oficinas e baixou as fotos e os PDFs. O SHA-256 dos arquivos baixados coincidiu com o registrado no armazenamento. Em ambas as direções, os projetos da outra oficina ficaram fora de Recebimentos e os endereços diretos da foto e do PDF retornaram HTTP 404.
- O navegador registrou uma foto obrigatória e uma complementar em cada oficina. A BMA usou o fluxo de câmera com dispositivo emulado e a BRJ selecionou um arquivo. O banco confirmou a oficina, a célula e o operador de cada foto. A foto obrigatória atualizou o item já previsto, com o operador da atualização preservado no registro. A galeria exibiu as miniaturas e abriu as quatro fotos ampliadas. O servidor devolveu HTTP 404 para as miniaturas e originais da outra oficina.
- No Android, BMA e BRJ substituíram uma foto obrigatória e adicionaram uma complementar. As duas ações abriram recibos confirmados no servidor e as fotos apareceram na galeria. A auditoria confirmou a oficina, a célula, a legenda e a identidade do operador em cada protocolo.
- Em BMA e BRJ, o Android abriu o manual PDF no visualizador do dispositivo. O serviço isolado registrou a transferência autorizada de cada arquivo, com HTTP 200.

### Formulários com evidências e correção

- Em celular e tablet, o navegador enviou 15 respostas de 14 tipos em cada oficina, entre texto, número, datas, horários, seleções, cadastros, foto simples, antes e depois, assinatura e uma resposta marcada como **Não se aplica**. A primeira confirmação foi descartada após a gravação. A retentativa recuperou o mesmo registro sem retransmitir os arquivos.
- A gestão de cada oficina devolveu três perguntas. O operador corrigiu o texto, a foto de antes e a assinatura. O registro voltou para análise com as demais respostas e a foto de depois preservadas. O portal e a operação abriram as evidências da própria oficina, e os endereços diretos das fotos e da assinatura da outra oficina retornaram HTTP 404. A auditoria conferiu a autoria, o recibo único e a integridade dos arquivos.
- No Android da BMA, o formulário reduzido confirmou a transmissão de texto, foto simples, antes e depois e assinatura. A gestão devolveu as três perguntas e o operador as corrigiu no Android. O PostgreSQL confirmou a revisão com a autoria original, a substituição das duas evidências e a preservação das respostas e mídias mantidas.
- Na BRJ, o Android enviou as quatro respostas e a gestão devolveu o registro. O operador concluiu a correção pelo navegador com a mesma identidade. As consultas do portal e da operação abriram as evidências revisadas do mesmo registro.

### Busca automática na lista de projetos

Ajuste do cenário **06** publicado no commit `d7c2d02ddd43ef40833680c26fbaa70538f3f36f`, implantação Railway `c475c86a-a6b6-4505-9a4d-851030201fe5` com estado `SUCCESS`. A busca atualiza os resultados após 250 ms sem digitação e a escolha do status aplica o filtro imediatamente. As duas entradas voltam à primeira página. A lista exibe o carregamento e conserva a abertura por QR Code. O código está em `src/app/operacao/operation-project-filters.tsx` e `src/app/operacao/operation-project-list.tsx`. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46514340709)

Passaram 774 testes web, o CI web e Android, o roteiro da busca em BMA a 390 pixels e BRJ a 800 pixels e sete verificações públicas. As duas oficinas receberam HTTP 404 na consulta direta à célula alheia.

O seletor de status no padrão do Android foi publicado no commit `d047644dabb7a1557462fda400b6692a9be29820`, implantação Railway `381b39b6-975e-49cd-8072-f82a115c275d` com estado `SUCCESS`. A lista em tela cheia tem a mesma ordem de opções, busca, opção atual marcada e botão **Cancelar**. Selecionar aplica o filtro imediatamente. Cancelar mantém o filtro anterior. O navegador passou em 390 e 800 pixels, incluindo busca de aprovação pendente, recusa da célula de outra oficina e troca de operador na BMA com a sessão do dispositivo preservada. Passaram 775 testes web, o CI web e Android e sete verificações públicas. [EM Operacional Web](https://em-web-production.up.railway.app/operacao) · [CI da entrega](https://github.com/enggavina/rm-mi-connect/actions/runs/46519196651)

### Apontamentos

BMA e BRJ concluíram início, pausa, retomada e encerramento no navegador. A conferência descartou a primeira confirmação de cada envio e verificou que o mesmo protocolo recuperava o evento já gravado. O PostgreSQL confirmou uma sessão encerrada por oficina, com quatro eventos em sequência, 32 minutos declarados e autoria do operador correto. As verificações cruzadas de apontamento receberam HTTP 404 para consulta e HTTP 403 para gravação.

O portal administrativo exibiu os quatro eventos e o autor para cada gestão. Ao abrir diretamente a sessão de outra oficina, o portal renderizou a página de contexto indisponível sem retornar os eventos.

No Android da BMA e da BRJ, o operador consultou os quatro recibos de início, pausa, retomada e encerramento. O banco confirmou a sequência, a autoria e os 27 minutos declarados em cada encerramento. A gestão consultou as duas sessões Android no portal da oficina de origem. O endereço direto da sessão de outra oficina exibiu a página de contexto indisponível, sem retornar os eventos.

### Aprovações de etapas

Cada oficina liberou, retornou e aprovou uma etapa pelo navegador. A liberação tinha somente a ação **Liberar**. Na etapa de retorno apareceram **Retornar** e **Aprovar**, e a confirmação do retorno exigiu observação. Após a última decisão, a origem saiu da lista de projetos ativos e o histórico permaneceu disponível. O PostgreSQL confirmou a alteração na célula de destino quando aplicável, um recibo por protocolo e uma entrada de histórico por decisão, com a autoria original. O portal de gestão consultou as decisões e o autor em cada oficina, e o servidor recusou as tentativas cruzadas nas duas direções.

BMA e BRJ confirmaram as três ações também pelo Android. O banco registrou uma decisão e uma entrada de histórico por protocolo, com a autoria do operador e o efeito na célula de destino quando aplicável. Cada gestão consultou as decisões feitas no Android e no navegador. Consultas diretas às decisões da outra oficina exibiram a página de contexto indisponível.

### Catálogo de peritagem

Em BMA e BRJ, o navegador abriu a aba **Peritagem**, acessou o editor do modelo vinculado e o registro revisado e retornou à aba selecionada. A consulta direta ao catálogo da outra oficina retornou HTTP 404 nas duas direções. No Android de referência, os formulários das células de peritagem foram exercitados pelo cartão **Formulários** do projeto.

### Conclusão da homologação online

O cenário **27** passou. A conferência reuniu os resultados das 26 entregas publicadas e o ensaio integrado em BMA e BRJ. Foram confirmados oito recebimentos com foto e nota fiscal, oito registros de foto, 16 eventos de apontamento e 12 decisões de etapa. A auditoria verificou a autoria, a leitura no portal da oficina de origem, a recuperação do mesmo protocolo após perda do recibo e as recusas cruzadas em projetos, registros, fotos e documentos. Em ambas as oficinas, a mudança de **Pendente** para **Executando** feita no cartão do navegador reapareceu após recarregar a lista e confirmou o mesmo recibo na retentativa.

**27 de 27 cenários online concluídos (100%)**. O Android 1.2.39, código 42, foi a referência para as telas e o comportamento. A conferência integrada usou uma compilação de homologação no emulador e o navegador em 390 e 800 pixels. O PostgreSQL isolado executou os contratos da operação. As identidades e o armazenamento foram providos pelo ambiente de teste. A implantação Railway `381b39b6-975e-49cd-8072-f82a115c275d` ficou em `SUCCESS` e passou nas sete verificações públicas. O piloto da equipe em tablets físicos e com identidades reais segue como homologação operacional separada. [EM Operacional Web](https://em-web-production.up.railway.app/operacao)
