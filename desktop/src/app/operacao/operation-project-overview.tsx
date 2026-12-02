import { Camera, CircleCheck, Clipboard, Folder, Image as ImageIcon, Info, MessageCircle, Timer } from 'lucide-react';
import { Icon } from '@/components/web/icons';
import type { loadBrowserProjectInformation, loadBrowserProjectSummary } from '@/server/operation/session';
import { OperationCellStatus } from './operation-cell-status';
import { OperationBack, OperationHeading, OperationNotice, OperationScreen, operationIssue } from './operation-screen';
import styles from './operation.module.css';

export function operationProjectHref(data: { cellId: string; projectId: string }) {
  return `/operacao/celulas/${data.cellId}/projetos/${data.projectId}`;
}

export function OperationProjectOverview({ result }: { result: Awaited<ReturnType<typeof loadBrowserProjectSummary>> }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const href = operationProjectHref(data);
  const gallery = data.photoProgress;
  const revisions = data.revisions ? ` · ${data.revisions} ${data.revisions === 1 ? 'revisão solicitada' : 'revisões solicitadas'}` : '';
  const menus = [
    { title: 'Informações do projeto', icon: Info, route: 'informacoes', detail: 'Cliente, equipamento, prazos e planejamento' },
    { title: 'Apontamentos de execução', icon: Timer, route: `execucao/${data.allocationId}`, detail: 'Início, pausa, retomada e encerramento do trabalho' },
    { title: 'Formulários', icon: Clipboard, route: 'formularios', detail: `${data.formCount} ${data.formCount === 1 ? 'vinculado' : 'vinculados'}${revisions}` },
    { title: 'Galeria', icon: ImageIcon, route: 'galeria', detail: gallery ? `${gallery.total} ${gallery.total === 1 ? 'foto registrada' : 'fotos registradas'} no projeto` : 'Fotos registradas no projeto' },
    { title: 'Registrar fotos', icon: Camera, route: 'registro-fotos', detail: 'Fotos obrigatórias ou complementares' },
    { title: 'Aprovações de etapas', icon: CircleCheck, route: 'aprovacao', detail: `${data.approvedStages} aprovadas · ${data.pendingStages} aguardando` },
    { title: 'Documentos', icon: Folder, route: 'documentos', detail: 'Anexos, nota fiscal e relatórios do projeto' },
    { title: 'Comentários', icon: MessageCircle, route: 'comentarios', detail: 'Histórico e observações da célula' },
  ];
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={`/operacao/celulas/${data.cellId}`}>Projetos da célula</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title={data.title} description="Acesse as informações e atividades deste projeto." />
    <section className={styles.card} aria-label="Resumo do projeto">
      <span className={styles.badge}>{data.status}</span>
      <h2>{data.equipment}</h2>
      <p>{data.client}</p>
      {data.scope && <p className={styles.muted}>{data.scope}</p>}
      {data.blocked && <OperationNotice error>{data.blocked}</OperationNotice>}
      {data.finalized && <OperationCellStatus title={data.title} status="finalizado" endpoint={`${href}/status`} />}
    </section>
    {gallery && <div className={styles.row}>
      <span className={styles.badge}>{gallery.confirmed} de {gallery.required} fotos obrigatórias registradas</span>
    </div>}
    <ul className={`${styles.cards} ${styles.projectMenus}`} aria-label="Atividades do projeto">
      {menus.map(({ title, route, detail, icon: MenuIcon }) => <li key={route}>
        <a className={styles.card} href={`${href}/${route}`} aria-label={title}>
          <span className={styles.cardAction}><MenuIcon size={26} aria-hidden="true" /><Icon name="chevron" /></span>
          <h2>{title}</h2><p className={styles.muted}>{detail}</p>
        </a>
      </li>)}
    </ul>
  </OperationScreen>;
}

export function OperationProjectInformation({ result }: { result: Awaited<ReturnType<typeof loadBrowserProjectInformation>> }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={operationProjectHref(data)}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title="Informações do projeto"
      description="Dados cadastrados do cliente, equipamento e execução." />
    {data.sections.map((section, index) => <details className={`${styles.card} ${styles.informationCard}`} key={section.title} open={index === 0 || undefined}>
      <summary className={styles.informationToggle}>
        <span><span className={styles.informationTitle}>{section.title}</span>
          <span className={styles.muted}>{section.fields.length} {section.fields.length === 1 ? 'informação disponível' : 'informações disponíveis'}</span>
        </span>
        <Icon name="chevron" size={22} />
      </summary>
      {section.fields.length ? <dl className={styles.informationFields}>{section.fields.map(item => <div key={item.label}>
        <dt className={styles.muted}>{item.label}</dt><dd>{item.value}</dd>
      </div>)}</dl> : <p className={styles.muted}>Nenhuma informação cadastrada nesta seção.</p>}
    </details>)}
  </OperationScreen>;
}
