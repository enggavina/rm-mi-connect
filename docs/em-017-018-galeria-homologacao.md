# EM-017 e EM-018 · Galeria de fotos do projeto

A melhoria está na aba **Fotos** do portal Web EM. A consulta de auditoria em produção foi somente leitura. O teste funcional usou projetos e imagens de ensaio em ambiente isolado.

## EM-017 · Filtro por célula

A galeria usava `rm_fotos.projeto_id` e paginava por número da foto, com a opção de mostrar ou priorizar as selecionadas para relatório. Uma foto de projeto pode ter `rm_fotos.celula_id` e `rm_fotos.celula_projeto_id`. A segunda referência identifica a alocação em `rm_celulas_projeto`. A captura Mobile preenche os vínculos no backend. O equipamento do projeto se vincula pelo cadastro do próprio projeto e os arquivos permanecem nas suas origens protegidas.

O filtro **Célula** lista as células do roteiro e as origens históricas que têm fotos acessíveis. As opções exibem contagens do acervo autorizado, e o cabeçalho mostra a quantidade de resultados da combinação atual. A seleção de células usa OU e combina com o filtro de fotos selecionadas para relatório. O usuário pode remover uma célula, voltar a todas ou limpar os filtros. Os filtros ficam na URL para a navegação e a paginação.

A galeria identifica a origem pelo vínculo gravado na foto. Quando a célula direta está ausente, usa a alocação da própria foto se o vínculo puder ser confirmado. Fotos com origem desconhecida ou conflitante aparecem em **Sem célula identificada**. Fotos de células históricas continuam associadas a suas origens quando acessíveis pelas mesmas regras de oficina e mídia.

| Auditoria de 04/12/2026 | Resultado |
|---|---:|
| Projetos com fotos analisados | 530 |
| Fotos registradas e fora da lixeira | 20.957 |
| Fotos sem célula identificada | 1.891 |
| Projetos com fotos sem célula identificada | 192 |
| Vínculos de origem conflitantes ou indisponíveis encontrados | 0 |
| Posições repetidas no roteiro | 1 posição compartilhada por duas alocações |

A consulta de auditoria é reproduzível pelo script `rm-mobile-supabase/scripts/em_audit_gallery_origins.sql`. O relatório por projeto ficou na pasta de evidências do trabalho.

## EM-018 · Ordenação pelo roteiro do projeto

A posição operacional vem de `rm_celulas_projeto.indice` nas alocações ativas do projeto. A clonagem fornece a posição inicial. A configuração específica do projeto prevalece durante toda a leitura da galeria. As aprovações e os fluxos de retorno não redefinem essa posição. A chave única de projeto e célula do esquema atual admite uma alocação dessa célula no roteiro. Em posições compartilhadas, o grupo mantém o número cadastrado e o identificador da célula fornece um desempate estável. Posições ausentes continuam sem número.

A opção inicial é **Fluxo do projeto — início ao fim**. Estão disponíveis o fluxo inverso, as datas crescente e decrescente, o número da foto e a opção de selecionadas primeiro. Nos modos de fluxo, a ordem dentro da célula usa data de registro crescente e desempate pelo ID da foto. Grupos sem posição, históricos ou de origem indefinida aparecem em seguida. A posição e as contagens mantêm o mesmo significado entre páginas. Cada grupo com fotos pode ser recolhido. O modal de ampliação permanece na mesma página e mantém filtros, posição de rolagem e grupos.

## Seleção para Report Building e mídia

A ação existente grava a seleção pelo ID da foto. A consulta nova conta todas as seleções acessíveis do projeto antes dos filtros. O SQL de ensaio comparou IDs, valores de seleção, número da foto e carimbo de atualização antes e depois das consultas. No navegador, a seleção de duas fotos ficou preservada ao aplicar o filtro de outras células. Uma terceira seleção foi mantida ao remover um chip e ao limpar todos os filtros. A ordem persistida do relatório continua sendo lida pelo Report Building.

A consulta de metadados retorna 24 fotos por página e usa o índice existente de projeto e célula. As miniaturas do portal usam a mesma autorização da mídia original e são solicitadas conforme a imagem entra na área visível. A ampliação solicita o original. Se o armazenamento não gerar a miniatura, o cartão ainda permite abrir a foto. Fontes externas do fluxo legado mantêm o carregamento progressivo existente. A medição de armazenamento com os arquivos reais está pendente da homologação integrada.

## Arquivos e validação

- Migração `242_rm_project_gallery_by_cell.sql` amplia as consultas do projeto e de atualização, além da leitura legada sob as políticas existentes de linha. A migração altera funções de leitura.
- A página `projetos/[id]/page.tsx`, o componente `project-gallery-section.tsx`, a galeria `project-photo-gallery.tsx` e o CSS do componente aplicam os controles, contagens, grupos e identificações.
- `project-gallery.ts`, `project-photo-policy.ts` e `server/web/data.ts` tratam a URL, o escopo da projeção, as contagens e a paginação.
- `photo.tsx`, `api/web/media/[id]/route.ts`, `workshop-media.ts` e `project-dossier-storage.ts` usam miniaturas protegidas e mantêm o acesso ao original.
- A base PostgreSQL foi reconstruída até a migração 242. Passaram o ensaio de filtros e ordem, a consulta legada com políticas de linha, a seleção para relatório, a atualização ao vivo, o cache Mobile e a busca do dossiê. Passaram 831 testes Web, verificação de tipos e compilação.
- O cenário de volume usou 5.009 fotos registradas de teste. Duas consultas paginadas por célula devolveram 24 fotos por página, sem sobreposição, em 61 ms no ensaio final local. O tempo mede PostgreSQL, sem transporte ou abertura de arquivos.
- As imagens de evidência usam componentes reais do portal e um transporte simulado. O ensaio cobriu filtro OU, remoção de chips, limpeza, três seleções preservadas, ordem inversa e ampliação sem perda da rolagem e com grupos recolhidos preservados. Uma largura de 760 px também foi verificada.
