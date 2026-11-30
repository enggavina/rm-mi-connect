import { MessageSquare } from 'lucide-react';
import type { OperationData } from '@/server/operation/policy';
import type { OperationResult } from '@/server/operation/service';
import type { BrowserOperationResult } from '@/server/operation/session';
import type { OperationCell } from '@/server/operation/browser-catalog';
import { templateSections } from '@/components/web/form-template-model';
import { canFillOnline } from '@/shared/online-form';
import { Icon } from '@/components/web/icons';
import { Details, Empty, Pagination, Status } from '@/components/web/ui';
import { OperationBack, OperationHeading, OperationNotice, OperationScreen, operationIssue, projectTitle, type OperationRoute } from './operation-screen';
import { SwitchOperator } from './operation-menu';
import { OperationFormEditor } from './operation-form-editor';
import styles from './operation.module.css';

export function operationPageNumber(page?: string | string[]) {
  if (page === undefined) return undefined;
  return typeof page === 'string' && /^[1-9][0-9]{0,4}$/.test(page) ? Number(page) : Number.NaN;
}

function OperationCells({ items, base, operatorName }: { items: Pick<OperationCell, 'id' | 'nome' | 'codigo'>[];
  base: OperationRoute; operatorName: string }) {
  return <>
    <OperationHeading eyebrow={base === '/operacao/validacao' ? 'Validação operacional' : 'Operação'}
      title="Escolha sua célula" description="Selecione onde você vai trabalhar para consultar os projetos alocados." />
    <div className={styles.row}>
      <span className={styles.badge}>{items.length} {items.length === 1 ? 'célula disponível' : 'células disponíveis'}</span>
      <span className={styles.muted}>{operatorName}</span>
    </div>
    {base === '/operacao' && <SwitchOperator />}
    {items.length > 0 ? <ul className={`${styles.cards} ${styles.cellCards}`} aria-label="Células permitidas">
      {items.map(cell => <li key={cell.id} className={styles.card}>
        {cell.codigo && <p className={styles.muted}>{cell.codigo}</p>}
        <h2>{cell.nome}</h2>
        <a className={styles.primaryButton} href={`${base}/celulas/${cell.id}`}>Entrar em {cell.nome}</a>
      </li>)}
    </ul> : <OperationNotice>Nenhuma célula está vinculada a este operador. Solicite o vínculo ao supervisor.</OperationNotice>}
  </>;
}

export function OperationCellCatalog({ result }: { result: BrowserOperationResult<OperationCell[]> }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  return <OperationScreen workshop={result.workshop} operatorName={result.operatorName}>
    <OperationCells items={result.data} base="/operacao" operatorName={result.operatorName} />
  </OperationScreen>;
}

function OperationProjects({ data, base }: { data: Extract<OperationData, { kind: 'projects' }>; base: OperationRoute }) {
  const cellPath = `${base}/celulas/${data.cell.id}`;
  return <>
    <OperationBack href={base}>Trocar célula</OperationBack>
    <OperationHeading eyebrow={data.cell.nome} title="Projetos alocados" description="Abra um projeto ou consulte as atividades da célula." />
    <span className={styles.badge}>{data.total} {data.total === 1 ? 'projeto alocado' : 'projetos alocados'}</span>
    {data.items.length > 0 ? <ul className={styles.cards} aria-label="Projetos liberados">
      {data.items.map(project => <li key={project.id} className={styles.card}>
        <h2>{projectTitle(project)}</h2>
        <p>{project.cliente || 'Cliente não informado'}</p>
        {project.numero && project.nome && <p className={styles.muted}>{project.nome}</p>}
        {project.descricao && project.descricao !== project.nome && <p>{project.descricao}</p>}
        {project.status && <div><Status value={project.status} /></div>}
        <a className={styles.primaryButton} href={`${cellPath}/projetos/${project.id}`}
          aria-label={`Abrir projeto · ${projectTitle(project)}`}>Abrir projeto</a>
      </li>)}
    </ul> : <section className="panel">
      <Empty title={data.total ? 'Página sem projetos' : 'Nenhum projeto liberado'} detail={data.total ? 'Volte para o início da lista.' : 'Os projetos aparecem aqui quando são liberados para esta célula.'}>
        {data.total > 0 && <a href={cellPath} className="button secondary">Ir à primeira página</a>}
      </Empty>
    </section>}
    {data.items.length > 0 && data.total > data.page_size && <div className={`panel ${styles.pagination}`}>
      <Pagination page={data.page} pageSize={data.page_size} total={data.total} base={cellPath} />
    </div>}
  </>;
}

function OperationProject({ data, base }: { data: Extract<OperationData, { kind: 'project' }>; base: OperationRoute }) {
  const { project } = data;
  const projectPath = `${base}/celulas/${data.cell.id}/projetos/${project.id}`;
  return <>
    <OperationBack href={`${base}/celulas/${data.cell.id}`}>Projetos da célula</OperationBack>
    <OperationHeading eyebrow={`${data.cell.nome} · ${projectTitle(project)}`} title={projectTitle(project)} description="Acesse as informações e atividades deste projeto." />
    <section className={styles.card} aria-label="Resumo do projeto">
      {project.status && <div><Status value={project.status} /></div>}
      <h2>{project.descricao || project.nome || 'Equipamento'}</h2>
      <p>{project.cliente || 'Cliente não informado'}</p>
    </section>
    {base === '/operacao' ? <ul className={`${styles.cards} ${styles.projectMenus}`} aria-label="Atividades do projeto">
      <li><a className={styles.card} href={`${projectPath}/informacoes`}>
        <span className={styles.cardAction}><Icon name="file" size={26} /><Icon name="chevron" size={20} /></span>
        <h2>Informações do projeto</h2><p className={styles.muted}>Cliente e equipamento</p>
      </a></li>
      <li><a className={styles.card} href={`${projectPath}/formularios`}>
        <span className={styles.cardAction}><Icon name="clipboard" size={26} /><Icon name="chevron" size={20} /></span>
        <h2>Formulários</h2><p className={styles.muted}>{data.forms.length} {data.forms.length === 1 ? 'vinculado' : 'vinculados'}</p>
      </a></li>
      <li><a className={styles.card} href={`${projectPath}/comentarios`}>
        <span className={styles.cardAction}><MessageSquare size={26} aria-hidden="true" /><Icon name="chevron" size={20} /></span>
        <h2>Comentários</h2><p className={styles.muted}>Histórico e observações da célula</p>
      </a></li>
    </ul> : <section aria-labelledby="formularios-projeto">
      <h2 id="formularios-projeto" className={styles.heading}>Formulários vinculados</h2>
      <OperationFormLinks data={data} projectPath={projectPath} />
    </section>}
  </>;
}

function OperationFormLinks({ data, projectPath }: { data: Extract<OperationData, { kind: 'project' }>; projectPath: string }) {
  return data.forms.length > 0 ? <ul className={styles.cards} aria-label="Formulários vinculados">
    {data.forms.map(form => <li key={form.id} className={styles.card}>
      <h3>{form.titulo || 'Formulário sem título'}</h3>
      <a className={styles.primaryButton} href={`${projectPath}/formularios/${form.id}`}>
        {projectPath.startsWith('/operacao/validacao/') ? 'Abrir formulário' : 'Abrir preenchimento'}
      </a>
    </li>)}
  </ul> : <OperationNotice>Nenhum formulário vinculado a este projeto na célula.</OperationNotice>;
}

export function OperationProjectSection({ result, section }: { result: OperationResult; section: 'informacoes' | 'formularios' }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  if (data.kind !== 'project') return operationIssue('unavailable');
  const projectPath = `/operacao/celulas/${data.cell.id}/projetos/${data.project.id}`;
  const info = section === 'informacoes';
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={projectPath}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell.nome} · ${projectTitle(data.project)}`}
      title={info ? 'Informações do projeto' : 'Formulários'} />
    {info ? <section className={styles.card}>
      <h2>Cliente e projeto</h2>
      <Details values={[[ 'Cliente', data.project.cliente ], [ 'Projeto', data.project.nome ], [ 'Descrição', data.project.descricao ]]} />
    </section> : <OperationFormLinks data={data} projectPath={projectPath} />}
  </OperationScreen>;
}

function OperationForm({ data, base, proof }: { data: Extract<OperationData, { kind: 'form' }>; base: OperationRoute; proof?: string }) {
  const { cell, project, form, questions } = data;
  const projectPath = `${base}/celulas/${cell.id}/projetos/${project.id}`;
  const canEdit = base === '/operacao' && proof && canFillOnline(questions);
  const sections = templateSections(questions);
  return <>
    <OperationBack href={base === '/operacao' ? `${projectPath}/formularios` : projectPath}>
      {base === '/operacao' ? 'Formulários do projeto' : 'Voltar ao projeto'}
    </OperationBack>
    <OperationHeading eyebrow={`${cell.nome} · ${projectTitle(project)}`}
      title={form.titulo || 'Formulário sem título'} description={form.descricao ?? undefined} />
    {canEdit ? <OperationFormEditor data={data} endpoint={`${projectPath}/formularios/${form.id}/enviar`} proof={proof} /> : <>
    <p className={styles.readOnly}>{proof && questions.length ? 'Para preencher este modelo, use o app mobile.' : 'Somente leitura'}</p>
    {sections.length ? <div className={styles.sections}>
      {sections.map(section => <details key={section.id} className={`panel ${styles.section}`}>
        <summary>{section.title}</summary>
        <div className={styles.sectionContent}>
          {section.description && <p className={styles.questionNote}>{section.description}</p>}
          {section.questions.length ? <ul className={styles.questions}>
            {section.questions.map(question => <li key={question.id}>
              <strong>{question.enunciado || 'Questão sem enunciado'}</strong>
              {question.obrigatorio && <span className={styles.questionNote}>Obrigatória</span>}
              {question.subtitulo && <p className={styles.questionNote}>{question.subtitulo}</p>}
              {question.items.length > 0 && <ul className={styles.choices}>
                {question.items.map(item => <li key={item.id}>{item.descricao}</li>)}
              </ul>}
            </li>)}
          </ul> : <p className={styles.questionNote}>Nenhuma pergunta nesta seção.</p>}
        </div>
      </details>)}
    </div> : <section className="panel">
      <Empty icon="clipboard" title="Formulário sem perguntas" />
    </section>}
    </>}
  </>;
}

export function OperationView({ result, kind, base = '/operacao' }: { result: OperationResult; kind: OperationData['kind']; base?: OperationRoute }) {
  if (result.status !== 'ok') return operationIssue(result.status, base);
  const { workshop, operatorName, data } = result;
  if (data.kind !== kind) return operationIssue('unavailable', base);
  return <OperationScreen base={base} workshop={workshop} operatorName={operatorName}>
    {data.kind === 'cells' && <OperationCells items={data.items} base={base} operatorName={operatorName} />}
    {data.kind === 'projects' && <OperationProjects data={data} base={base} />}
    {data.kind === 'project' && <OperationProject data={data} base={base} />}
    {data.kind === 'form' && <OperationForm data={data} base={base} proof={result.submissionProof} />}
  </OperationScreen>;
}
