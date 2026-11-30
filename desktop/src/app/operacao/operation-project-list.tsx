import { MessageSquare } from 'lucide-react';
import { date, Pagination } from '@/components/web/ui';
import type { BrowserProjectFilters } from '@/server/operation/browser-catalog';
import { projectListStatuses, type OperationProjectPage } from '@/server/operation/project-cache';
import type { BrowserOperationResult } from '@/server/operation/session';
import { cellStatusLabels, type CellStatus } from '@/server/web/cell-statuses';
import { OperationBack, OperationHeading, OperationNotice, OperationScreen, operationIssue } from './operation-screen';
import { OperationProjectQr } from './operation-project-qr';
import { OperationApprovalsHistory, OperationFrontPhoto } from './operation-project-activity';
import { OperationCellStatus } from './operation-cell-status';
import styles from './operation.module.css';

function projectStatusLabel(status: '' | 'waiting' | CellStatus) {
  if (status === 'waiting') return 'Aguardando aprovação';
  return status ? cellStatusLabels[status] : 'Todos';
}

export function OperationProjectList({ result, filters }: {
  result: BrowserOperationResult<OperationProjectPage>;
  filters: BrowserProjectFilters;
}) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const base = `/operacao/celulas/${data.cell_id}`;
  const filtered = Boolean(filters.q || filters.status);
  const beyondLastPage = data.page > 1 && data.items.length === 0;
  const filterParams = { q: filters.q, status: filters.status };
  const filterQuery = new URLSearchParams(Object.entries(filterParams).filter((pair): pair is [string, string] => Boolean(pair[1]))).toString();
  const firstPage = filterQuery ? `${base}?${filterQuery}` : base;
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href="/operacao">Trocar célula</OperationBack>
    <OperationHeading eyebrow={data.cell_name} title="Projetos alocados" description="Abra um projeto ou consulte as atividades da célula." />
    <span className={styles.badge}>{data.total} {data.total === 1 ? 'projeto alocado' : 'projetos alocados'}</span>
    <OperationProjectQr endpoint={`${base}/abrir`} />
    {filters.qr && <OperationNotice error>{filters.qr === 'invalido'
      ? 'Use o QR Code de uma etiqueta EM ou digite o código do projeto.'
      : 'Este projeto não está disponível nesta célula.'}</OperationNotice>}
    <form action={base} className={styles.filters}>
      <label className={styles.field}>Buscar projeto / OS, cliente ou equipamento
        <input name="q" type="search" maxLength={120} defaultValue={filters.q} />
      </label>
      <label className={styles.field}>Status
        <select name="status" defaultValue={filters.status ?? ''}>
          {([...projectListStatuses.filter(status => status !== 'waiting'), 'waiting'] as const).map(status =>
            <option key={status} value={status}>{projectStatusLabel(status)}</option>)}
        </select>
      </label>
      <div className={styles.row}>
        <button type="submit" className={styles.primaryButton}>Buscar</button>
        {filtered && <a className={styles.secondaryButton} href={base}>Limpar filtros</a>}
      </div>
    </form>
    {beyondLastPage && <a className={styles.secondaryButton} href={firstPage}>Ir à primeira página</a>}
    {!beyondLastPage && !data.items.length && <OperationNotice>{filtered
      ? 'Nenhum projeto corresponde à busca e ao status selecionados.'
      : 'Nenhum projeto liberado para esta célula.'}</OperationNotice>}
    {data.items.length > 0 && data.total > 25 &&
      <Pagination page={data.page} pageSize={25} total={data.total} base={base} filters={filterParams} />}
    {!!data.items.length && <ul className={styles.cards} aria-label="Projetos liberados">
      {data.items.map(project => {
        const title = project.number ? `OS ${project.number}` : 'Projeto em recebimento';
        const projectPath = `${base}/projetos/${project.project_id}`;
        const expired = project.deadline && Date.parse(project.deadline) < Date.now() && project.status !== 'finalizado';
        return <li className={styles.card} key={project.allocation_id}>
          <div className={styles.cardHeader}><h2>{title}</h2>
            <a className={styles.commentShortcut} href={`${projectPath}/comentarios`} aria-label={`Comentários · ${title}`}>
              <MessageSquare size={22} aria-hidden="true" />
            </a>
          </div>
          <p>{project.client}</p>
          {project.name && <p className={styles.muted}>{project.name}</p>}
          {project.equipment && project.equipment !== project.name && <p>{project.equipment}</p>}
          {project.front_photo_url && <OperationFrontPhoto title={title} endpoint={`${projectPath}/foto-frontal`} />}
          <OperationCellStatus key={project.allocation_updated_at} title={title} status={project.status} endpoint={`${projectPath}/status`} />
          <div className={styles.row}>
            <span className={styles.badge}>{project.approved_count} {project.approved_count === 1 ? 'etapa aprovada' : 'etapas aprovadas'}</span>
            <span className={styles.badge}>{project.approval_log_count} {project.approval_log_count === 1 ? 'registro no histórico' : 'registros no histórico'}</span>
            {project.blocked && <span className={styles.alertBadge}>Execução bloqueada</span>}
            {project.deadline && <span className={expired ? styles.alertBadge : styles.badge}>Prazo: {date(project.deadline)}</span>}
          </div>
          {project.approval_log_count > 0 && <OperationApprovalsHistory endpoint={`${projectPath}/historico`} />}
          <a className={styles.primaryButton} href={projectPath}
            aria-label={`Abrir projeto · ${title}`}>Abrir projeto</a>
        </li>;
      })}
    </ul>}
    {data.items.length > 0 && data.total > 25 &&
      <Pagination page={data.page} pageSize={25} total={data.total} base={base} filters={filterParams} />}
  </OperationScreen>;
}
