'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { changeSavedProjectView } from '@/server/web/project-list-actions';
import type { ProjectListData } from '@/server/web/project-list-data';
import { deadlineStates, emptyProjectView, isEmptyOperator, maxProjectFilters, mobileVisibilityStates, nextProjectSort, operatorsFor,
  projectFilterFields, projectFilterOperators, projectListHref, projectSortColumns, projectViewSchema, relativePeriods,
  type ProjectCondition, type ProjectFilterField, type ProjectListView, type ProjectSortColumn, type ProjectViewCommand } from '@/shared/project-list-view';
import { displayProjectNumber } from '@/shared/project-number';
import { Empty, Pagination, ProjectDeadline, Status, date } from './ui';
import { Icon } from './icons';
import s from './project-list.module.css';

const fields = Object.keys(projectFilterFields) as ProjectFilterField[];
const columns = Object.keys(projectSortColumns) as ProjectSortColumn[];
const entries = (choices: Record<string, string>) => Object.entries(choices).map(([id, label]) => ({ id, label }));

function RuleValues({ rule, choices, change }: { rule: ProjectCondition; choices: ProjectListData['choices']; change: (patch: Partial<ProjectCondition>) => void }) {
  if (isEmptyOperator(rule.op)) return null;
  const { field, op } = rule;
  const options = op === 'period' ? entries(relativePeriods)
    : field === 'dueState' ? entries(deadlineStates)
    : field === 'mobileVisibility' ? entries(mobileVisibilityStates)
    : field === 'responsible' ? [{ id: 'me', label: 'Eu' }, ...choices.responsible]
    : field in choices ? choices[field as keyof typeof choices] : null;
  if (options) return <label className="field"><span className="field-label">Valor</span>
    <select value={rule.value} onChange={event => change({ value: event.target.value })}>
      <option value="">Selecione</option>
      {rule.value && !options.some(option => option.id === rule.value) && <option value={rule.value}>Valor salvo indisponível</option>}
      {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  </label>;
  return <>
    <label className="field"><span className="field-label">{op === 'between' ? 'De' : 'Valor'}</span>
      <input type={projectFilterFields[field].kind === 'date' ? 'date' : 'text'} maxLength={100}
        value={rule.value} onChange={event => change({ value: event.target.value })} />
    </label>
    {op === 'between' && <label className="field"><span className="field-label">Até</span><input type="date"
      value={rule.end} onChange={event => change({ end: event.target.value })} /></label>}
  </>;
}

export function ProjectListPanel({ data, planning }: { data: ProjectListData; planning: boolean }) {
  const [draft, setDraft] = useState(data.view);
  const [showFilters, setShowFilters] = useState(data.view.conditions.length > 0);
  const [modal, setModal] = useState<'create' | 'edit' | 'duplicate' | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const selected = data.saved.find(view => view.id === data.selected);
  const blockedDefault = data.defaultBlocked && data.saved.find(view => view.is_default);
  const active = data.view.conditions.length + Number(Boolean(data.view.q)) + Number(Boolean(data.view.sort));
  const allowedFields = planning ? fields : fields.filter(field => field !== 'cell');

  function apply(view: ProjectListView) {
    const parsed = projectViewSchema.safeParse(view);
    if (!parsed.success) { setError('Confira os valores das condições antes de aplicar.'); setShowFilters(true); return; }
    setError('');
    window.location.assign(projectListHref(parsed.data, data.selected));
  }
  function change(index: number, patch: Partial<ProjectCondition>) {
    setDraft(view => ({ ...view, conditions: view.conditions.map((rule, i) => i === index ? { ...rule, ...patch } : rule) }));
  }
  function open(kind: NonNullable<typeof modal>) {
    setError('');
    setName(kind === 'edit' ? selected?.name ?? '' : kind === 'duplicate' ? `Cópia de ${selected?.name ?? ''}`.slice(0, 60) : '');
    setModal(kind);
  }
  function manage(command: ProjectViewCommand) {
    setError('');
    startTransition(async () => {
      const reply = await changeSavedProjectView(command);
      if (!reply.ok) { setError(reply.error); return; }
      setModal(null);
      if (command.action === 'delete') window.location.assign(projectListHref(data.view));
      else if (command.action !== 'default') window.location.assign(projectListHref(null, reply.id));
      else window.location.reload();
    });
  }
  function saveNamed() {
    const trimmed = name.trim();
    if (!trimmed) { setError('Informe um nome para o filtro.'); return; }
    if (modal === 'duplicate' && selected) {
      manage({ action: 'duplicate', id: selected.id, revision: selected.revision, copy_id: crypto.randomUUID(), name: trimmed });
      return;
    }
    const parsed = projectViewSchema.safeParse(draft);
    if (!parsed.success) { setError('Confira os valores das condições antes de salvar.'); return; }
    if (modal === 'edit' && selected) manage({ action: 'edit', id: selected.id, revision: selected.revision, name: trimmed, view: parsed.data });
    else manage({ action: 'create', id: crypto.randomUUID(), name: trimmed, view: parsed.data });
  }

  return <section className="panel" aria-busy={pending}>
    <div className="panel-header"><h2>Projetos <span className="inline-count">{data.total}</span></h2></div>
    <form className="filters" onSubmit={event => { event.preventDefault(); apply(draft); }}>
      <div className="search-field"><Icon name="search" size={16} /><input type="search" aria-label="Buscar número, projeto, cliente ou equipamento"
        value={draft.q} placeholder="Buscar projeto, cliente ou equipamento" maxLength={100} onChange={event => setDraft({ ...draft, q: event.target.value })} /></div>
      <button type="button" className="button secondary" aria-expanded={showFilters} aria-controls="project-filter-rules" onClick={() => setShowFilters(!showFilters)}>
        Filtros {active > 0 && <span className="inline-count" aria-label={`${active} ativos`}>{active}</span>}
      </button>
      <button className="button secondary" type="submit">Aplicar</button>
      <a className="button ghost" href={projectListHref(emptyProjectView)}>Limpar filtros</a>
    </form>
    <div className={s.saved}>
      <label className="field"><span className="field-label">Filtros salvos</span>
        <select value={data.selected ?? ''} onChange={event => window.location.assign(event.target.value ? projectListHref(null, event.target.value) : projectListHref(emptyProjectView))}
          disabled={pending}>
          <option value="">Nenhum filtro salvo aplicado</option>
          {data.saved.map(view => <option key={view.id} value={view.id}
            disabled={!planning && view.view.conditions.some(rule => rule.field === 'cell')}>{view.name}{view.is_default ? ' · Padrão' : ''}</option>)}
        </select>
      </label>
      <button type="button" className="button secondary" disabled={pending} onClick={() => open('create')}>Salvar filtro</button>
      {selected && <div className={s.actions}>
        <button type="button" className="button ghost small" disabled={pending} onClick={() => open('edit')}>Editar</button>
        <button type="button" className="button ghost small" disabled={pending} onClick={() => open('duplicate')}>Duplicar</button>
        <button type="button" className="button ghost small" disabled={pending}
          onClick={() => manage({ action: 'default', id: selected.id, revision: selected.revision, enabled: !selected.is_default })}>
          {selected.is_default ? 'Remover padrão' : 'Definir como padrão'}
        </button>
        <button type="button" className="button ghost small" disabled={pending}
          onClick={() => { if (window.confirm(`Excluir o filtro “${selected.name}”?`)) manage({ action: 'delete', id: selected.id, revision: selected.revision }); }}>Excluir</button>
      </div>}
    </div>
    {blockedDefault && <div className="notice">
      <p role="status">Seu filtro padrão usa células. Seu acesso atual não inclui esse filtro.</p>
      <button type="button" className="button secondary small" disabled={pending}
        onClick={() => manage({ action: 'default', id: blockedDefault.id, revision: blockedDefault.revision, enabled: false })}>Remover padrão</button>
    </div>}
    {!!error && <p className="notice error" role="alert">{error}</p>}
    {showFilters && <fieldset id="project-filter-rules" className={s.rules}>
      <legend>Condições</legend>
      <label className="field"><span className="field-label">Combinar condições</span>
        <select value={draft.match} onChange={event => setDraft({ ...draft, match: event.target.value === 'any' ? 'any' : 'all' })}>
          <option value="all">Todas as condições (E)</option><option value="any">Qualquer condição (OU)</option>
        </select>
      </label>
      {draft.conditions.map((rule, index) => <div className={s.rule} key={index}>
        <label className="field"><span className="field-label">Campo</span>
          <select value={rule.field} onChange={event => change(index, { field: event.target.value as ProjectFilterField, op: 'eq', value: '', end: '' })}>
            {allowedFields.map(field => <option key={field} value={field}>{projectFilterFields[field].label}</option>)}
          </select>
        </label>
        <label className="field"><span className="field-label">Operador</span>
          <select value={rule.op} onChange={event => change(index, { op: event.target.value as ProjectCondition['op'], value: '', end: '' })}>
            {operatorsFor(rule.field).map(key => <option key={key} value={key}>{projectFilterOperators[key]}</option>)}
          </select>
        </label>
        <RuleValues rule={rule} choices={data.choices} change={patch => change(index, patch)} />
        <button type="button" className="button ghost small" aria-label={`Remover condição ${index + 1}`}
          onClick={() => setDraft({ ...draft, conditions: draft.conditions.filter((_, i) => i !== index) })}>Remover</button>
      </div>)}
      <div className={s.actions}>
        <button type="button" className="button secondary small" disabled={draft.conditions.length >= maxProjectFilters}
          onClick={() => setDraft({ ...draft, conditions: [...draft.conditions, { field: 'number', op: 'contains', value: '', end: '' }] })}>Adicionar condição</button>
        <button type="button" className="button small" onClick={() => apply(draft)}>Aplicar filtros</button>
      </div>
    </fieldset>}
    {modal && <form className={s.saved} onSubmit={event => { event.preventDefault(); saveNamed(); }}>
      <label className="field"><span className="field-label">{modal === 'duplicate' ? 'Nome da cópia' : 'Nome do filtro'}</span>
        <input value={name} onChange={event => setName(event.target.value)} maxLength={60} required disabled={pending} autoFocus />
      </label>
      <button className="button" type="submit" disabled={pending}>{modal === 'duplicate' ? 'Salvar cópia' : 'Confirmar filtro'}</button>
      <button className="button secondary" type="button" disabled={pending} onClick={() => setModal(null)}>Cancelar</button>
    </form>}
    <ProjectTable data={data} />
    <Pagination {...data} base="/projetos" filters={{ view: JSON.stringify(data.view), saved: data.selected ?? undefined }} />
  </section>;
}

function ProjectTable({ data }: { data: ProjectListData }) {
  function direction(column: ProjectSortColumn) {
    if (data.view.sort?.column !== column) return 'none';
    return data.view.sort.direction === 'asc' ? 'ascending' : 'descending';
  }
  return <>
    <div className="table-scroll"><table className="data-table">
      <thead><tr>{columns.map(column => {
        const current = direction(column);
        const action = current === 'none' ? 'Ordenar crescente' : current === 'ascending' ? 'Ordenar decrescente' : 'Remover ordenação';
        return <th key={column} aria-sort={current}>
          <a className={s.sort} aria-label={`${action} por ${projectSortColumns[column]}`}
            href={projectListHref(nextProjectSort(data.view, column), data.selected)}>
            {projectSortColumns[column]} <span aria-hidden="true">{current === 'ascending' ? '↑' : current === 'descending' ? '↓' : '↕'}</span>
          </a>
        </th>;
      })}<th>Visibilidade no Mobile</th><th className="table-action">Abrir</th></tr></thead>
      <tbody>{data.rows.map(project => {
        const number = displayProjectNumber(project.numero) || 'Recebimento sem OS';
        return <tr key={project.id}>
          <td><Link className="table-title" href={`/projetos/${project.id}`}>{number}</Link></td>
          <td>{project.equipamento || 'Não descrito'}</td><td>{project.cliente_nome || 'Não informado'}</td>
          <td><Status value={project.status_pcp} /></td>
          <td className="table-number"><ProjectDeadline project={project} /></td>
          <td className="table-number">{date(project.data_contratual)}</td>
          <td className="table-number">{date(project.updated_at)}</td>
          <td>{mobileVisibilityStates[project.mobile_visibility]}</td>
          <td className="table-action"><Link href={`/projetos/${project.id}`} aria-label={`Abrir projeto ${number}`}><Icon name="arrow" size={15} /></Link></td>
        </tr>;
      })}</tbody>
    </table></div>
    {!data.rows.length && <Empty title="Nenhum projeto encontrado" detail="Ajuste a busca e as condições aplicadas." />}
  </>;
}
