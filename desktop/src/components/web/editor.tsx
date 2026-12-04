'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { saveProject, saveProjectWithEquipment, planCell, type WebActionResult } from '@/server/web/actions';
import type { WebRow } from '@/server/web/data';
import { Icon } from './icons';
import { planningPriorities, planningPriorityLabels } from './pcp-model';
import { EngineeringSaveNotice, useEngineeringSave } from './engineering-save';
import { projectRouteDestination } from './project-route-model';
import { projectMilestoneChanges, projectMilestoneFields } from './project-milestone-model';
import { equipmentDisplayValue, equipmentFieldGroups, equipmentFieldLabels, projectEquipmentChanges, projectEquipmentDraft, projectEquipmentMatches, type ProjectEquipmentField } from './project-equipment-model';
import type { ProjectEquipmentSnapshot } from '@/server/web/project-equipment-policy';
import equipmentStyles from './project-equipment.module.css';
import { equipmentTypeLabel } from './engineering-model';
import { canChangeProjectEquipmentType, canUseProjectEquipmentBundle, projectEquipmentType } from './project-equipment-type-model';
import { allocationStatusOptions, cellStatusLabels } from '@/server/web/cell-statuses';
import { ProjectClientFields } from './project-client-fields';
import { displayProjectNumber } from '@/shared/project-number';

// A retry repeats the frozen request after an ambiguous transport response.
function useSave(action: (input: unknown) => Promise<WebActionResult>, done: (result: Extract<WebActionResult, { ok: true }>) => void) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [uncertain, setUncertain] = useState(false);
  const attempt = useRef<Record<string, unknown> | null>(null); const inFlight = useRef(false);
  async function submit(payload: Record<string, unknown>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    if (!attempt.current) attempt.current = { ...payload, submissionId: crypto.randomUUID() };
    try {
      const result = await action(attempt.current);
      if (result.ok) { attempt.current = null; setUncertain(false); done(result); }
      else {
        setError(result.error + (result.fieldErrors ? ' ' + Object.keys(result.fieldErrors).join(', ') : ''));
        setUncertain(result.code === 'UNAVAILABLE');
        if (result.code !== 'UNAVAILABLE') attempt.current = null;
      }
    } catch { setUncertain(true); setError('A conexão foi interrompida. Tente confirmar novamente: o mesmo protocolo será usado para evitar duplicação.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return { busy, error, uncertain, submit };
}

const nullable = (form: FormData, name: string) => String(form.get(name) ?? '').trim() || null;
// Date inputs represent a calendar day in Brazil, independent of the browser timezone.
const day = (value: FormDataEntryValue | null) => value ? `${String(value)}T12:00:00-03:00` : null;
const inputDay = (value: unknown) => value ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(String(value))) : '';

export function ProjectEditor({ project, clients, types, users, statuses, hasAllocations = false, equipmentSnapshot }: { project?: WebRow; clients: WebRow[]; types: WebRow[]; users: WebRow[]; statuses: WebRow[]; hasAllocations?: boolean; equipmentSnapshot?: ProjectEquipmentSnapshot | null }) {
  const currentNumber = displayProjectNumber(project?.numero);
  const [id] = useState(() => project?.id || crypto.randomUUID());
  const [equipmentId] = useState(() => equipmentSnapshot?.equipment?.id || crypto.randomUUID());
  const [tab, setTab] = useState<'project' | 'equipment'>('project');
  const [equipment, setEquipment] = useState(() => projectEquipmentDraft(equipmentSnapshot ?? { equipment: null } as ProjectEquipmentSnapshot));
  const [confirmEquipment, setConfirmEquipment] = useState(false);
  const currentType = projectEquipmentType(equipmentSnapshot);
  const [equipmentType, setEquipmentType] = useState(currentType);
  const canChangeType = !project || canChangeProjectEquipmentType(equipmentSnapshot, hasAllocations);
  const typeChanged = equipmentType !== currentType;
  const [dateError, setDateError] = useState('');
  const usableEquipment = !project || !!equipmentSnapshot && projectEquipmentMatches(equipmentSnapshot, project as any)
    && canUseProjectEquipmentBundle(equipmentSnapshot, hasAllocations);
  let proposedEquipment: ReturnType<typeof projectEquipmentChanges> = {};
  try { proposedEquipment = projectEquipmentChanges(equipmentSnapshot ?? { equipment: null } as ProjectEquipmentSnapshot, equipment); } catch { /* Validation is shown when submitting. */ }
  const changedEquipmentFields = Object.keys(proposedEquipment) as ProjectEquipmentField[];
  const save = useSave(usableEquipment ? saveProjectWithEquipment : saveProject, result => { window.location.assign(`/projetos/${result.data.id}`); });
  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form); const changes: Record<string, unknown> = {};
    const number = nullable(data, 'numero');
    if (!project || displayProjectNumber(number) !== currentNumber.trim()) changes.numero = number;
    for (const key of ['nome', 'cliente_id', 'escopo_abreviado', 'gestor_responsavel_id', 'contato', 'proprietario', 'eventualidades', 'replanejamento_motivo', 'status_pcp']) {
      const value = nullable(data, key);
      if (!project || value !== (project[key] ?? null)) changes[key] = value;
    }
    for (const key of ['data_prevista_inicio', 'data_prevista_final', 'data_contratual', 'data_renegociada']) {
      // Unchanged dates retain their original instant and precision.
      if (!project || String(data.get(key) || '') !== inputDay(project[key])) changes[key] = day(data.get(key));
    }
    const milestoneValues = Object.fromEntries(projectMilestoneFields.map(field => [field, nullable(data, field)])) as Record<typeof projectMilestoneFields[number], string | null>;
    const milestones = projectMilestoneChanges(milestoneValues, project);
    if (milestones.error) { setDateError(milestones.error); return; }
    Object.assign(changes, milestones.changes);
    setDateError('');
    if (!usableEquipment) { if (!Object.keys(changes).length) { setDateError('Não há alterações para salvar.'); return; } void save.submit({ id, expected_updated_at: project?.updated_at ?? null, changes }); return; }
    if ((!project || equipmentSnapshot?.binding_state === 'missing') && !equipmentType) { setDateError('Selecione o tipo de equipamento para criar o equipamento e seu roteiro.'); setTab('project'); return; }
    try {
      const equipmentChanges = projectEquipmentChanges(equipmentSnapshot ?? { equipment: null } as ProjectEquipmentSnapshot, equipment);
      if (project && equipmentSnapshot?.binding_state === 'linked' && !Object.keys(changes).length && !Object.keys(equipmentChanges).length && !typeChanged) { setDateError('Não há alterações para salvar.'); return; }
      if (project && equipmentSnapshot?.binding_state === 'linked' && Object.keys(equipmentChanges).length && !confirmEquipment) { setDateError('Confirme as alterações dos dados do equipamento.'); setTab('equipment'); return; }
      void save.submit({ id, expected_updated_at: project?.updated_at ?? null, changes,
        equipment: { id: equipmentId, expected_updated_at: equipmentSnapshot?.equipment?.updated_at ?? null,
          tipo_equipamento_id: equipmentType || null,
          expected_context_version: equipmentSnapshot?.context_version ?? null, changes: equipmentChanges } });
    } catch (error) { setDateError(error instanceof Error ? error.message : 'Confira os dados do equipamento.'); setTab('equipment'); }
  };
  return <form onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
    {dateError && <div role="alert" className="notice error">{dateError}</div>}
    {save.error && <div role="alert" className="notice error">{save.error}</div>}
    {save.uncertain && <div className="notice">Os campos permanecem protegidos até confirmar o resultado deste envio.</div>}
    <div className="tabs" aria-label="Cadastro do projeto"><button type="button" aria-pressed={tab === 'project'} onClick={() => setTab('project')}>Projeto</button><button type="button" aria-pressed={tab === 'equipment'} onClick={() => setTab('equipment')}>Equipamento</button></div>
    <fieldset disabled={save.busy || save.uncertain} style={{ margin: 0, padding: 0, border: 0 }}><div className="form-grid" style={{ display: tab === 'project' ? undefined : 'none' }}>
      <div className="field"><label htmlFor="numero">Número da OS / projeto</label><input id="numero" name="numero" defaultValue={currentNumber} maxLength={100} placeholder="Atribuído pelo planejamento" /></div>
      <ProjectClientFields clients={clients as { id: string; nome: string | null }[]} initialName={project?.nome || ''} initialClientId={project?.cliente_id || ''} autoFill={!project} disabled={save.busy || save.uncertain} />
      <div className="field"><label htmlFor="equipment-type">Tipo de equipamento{!project || equipmentSnapshot?.binding_state === 'missing' ? ' *' : ''}</label><select id="equipment-type" value={equipmentType} required={!project || equipmentSnapshot?.binding_state === 'missing'} disabled={!usableEquipment || !canChangeType} onChange={event => setEquipmentType(event.target.value)}>
        <option value="">Não informado</option>{equipmentType && !types.some(type => type.id === equipmentType) && <option value={equipmentType} disabled>Tipo atual indisponível</option>}{types.map(type => <option key={type.id} value={type.id}>{equipmentTypeLabel(type)}</option>)}
      </select><p className="form-note">{!usableEquipment ? 'O vínculo precisa ser confirmado antes de alterar o tipo.' : !canChangeType ? 'O tipo permanece preservado porque já existe roteiro ou trabalho operacional.' : 'O tipo é vinculado ao equipamento. O roteiro inicial é copiado para este projeto e pode ser planejado independentemente.'}</p></div>
      <div className="field"><label htmlFor="status_pcp">Status PCP</label><select id="status_pcp" name="status_pcp" defaultValue={project ? project.status_pcp || '' : 'aguardando_recebimento_equipamento'}><option value="">Sem status definido</option>{statuses.map(row => <option key={row.id} value={row.option_key}>{row.bubble_display}</option>)}</select></div>
      <div className="field"><label htmlFor="gestor_responsavel_id">Gestor responsável</label><select id="gestor_responsavel_id" name="gestor_responsavel_id" defaultValue={project?.gestor_responsavel_id || ''}><option value="">Não definido</option>{project?.gestor_responsavel_id && !users.some(row => row.id === project.gestor_responsavel_id) && <option value={project.gestor_responsavel_id}>Gestor atual · vínculo anterior</option>}{users.filter(row => row.status === 'ativo' || row.id === project?.gestor_responsavel_id).map(row => <option key={row.id} value={row.id}>{row.nome}</option>)}</select></div>
      <div className="field"><label htmlFor="data_prevista_inicio">Início previsto</label><input id="data_prevista_inicio" name="data_prevista_inicio" type="date" defaultValue={inputDay(project?.data_prevista_inicio)} /></div>
      <div className="field"><label htmlFor="data_prevista_final">Entrega prevista</label><input id="data_prevista_final" name="data_prevista_final" type="date" defaultValue={inputDay(project?.data_prevista_final)} /></div>
      <div className="field"><label htmlFor="data_contratual">Data contratual</label><input id="data_contratual" name="data_contratual" type="date" defaultValue={inputDay(project?.data_contratual)} /></div>
      <div className="field"><label htmlFor="data_renegociada">Data renegociada</label><input id="data_renegociada" name="data_renegociada" type="date" defaultValue={inputDay(project?.data_renegociada)} /></div>
      <div className="field"><label htmlFor="data_inicio_peritagem">Início da peritagem</label><input id="data_inicio_peritagem" name="data_inicio_peritagem" type="date" defaultValue={project?.data_inicio_peritagem || ''} /></div>
      <div className="field"><label htmlFor="data_fim_peritagem">Fim da peritagem</label><input id="data_fim_peritagem" name="data_fim_peritagem" type="date" defaultValue={project?.data_fim_peritagem || ''} /></div>
      <div className="field"><label htmlFor="data_inicio_reparo">Início do reparo</label><input id="data_inicio_reparo" name="data_inicio_reparo" type="date" defaultValue={project?.data_inicio_reparo || ''} /></div>
      <div className="field"><label htmlFor="data_fim_reparo">Fim do reparo</label><input id="data_fim_reparo" name="data_fim_reparo" type="date" defaultValue={project?.data_fim_reparo || ''} /></div>
      <div className="field"><label htmlFor="contato">Contato</label><input id="contato" name="contato" defaultValue={project?.contato || ''} maxLength={500} /></div>
      <div className="field"><label htmlFor="proprietario">Proprietário</label><input id="proprietario" name="proprietario" defaultValue={project?.proprietario || ''} maxLength={500} /></div>
      <div className="field span-all"><label htmlFor="escopo_abreviado">Escopo do serviço</label><textarea id="escopo_abreviado" name="escopo_abreviado" defaultValue={project?.escopo_abreviado || ''} maxLength={5000} /></div>
      <div className="field span-all"><label htmlFor="eventualidades">Eventualidades</label><textarea id="eventualidades" name="eventualidades" defaultValue={project?.eventualidades || ''} maxLength={10000} /></div>
      <div className="field span-all"><label htmlFor="replanejamento_motivo">Observação do replanejamento</label><textarea id="replanejamento_motivo" name="replanejamento_motivo" defaultValue={project?.replanejamento_motivo || ''} maxLength={5000} /></div>
    </div><div style={{ display: tab === 'equipment' ? undefined : 'none' }}>
      {!usableEquipment ? <p className="notice">{!equipmentSnapshot ? 'Não foi possível confirmar o equipamento. Recarregue a página para tentar novamente; os dados do projeto podem ser salvos separadamente.'
        : equipmentSnapshot.project.closed ? 'Projeto encerrado. Os dados técnicos permanecem somente para consulta.'
        : !projectEquipmentMatches(equipmentSnapshot, project as any) ? 'O projeto mudou durante a consulta. Recarregue a página antes de editar o equipamento.'
        : 'O vínculo do equipamento exige revisão antes de editar. Os dados do projeto podem ser salvos separadamente.'}</p> : <>
        {equipmentFieldGroups.map(group => <fieldset key={group.id}><legend>{group.title}</legend><div className="form-grid">{group.fields.map(field => <div className={`field ${'multiline' in field ? 'span-all' : ''}`} key={field.key}>
          <label htmlFor={`project-equipment-${field.key}`}>{field.label}</label>
          {field.key === 'placa_motor' ? <select id={`project-equipment-${field.key}`} value={equipment[field.key]} onChange={event => { setEquipment(current => ({ ...current, [field.key]: event.target.value })); setConfirmEquipment(false); }}><option value="">Não informado</option><option value="c___placa">Com placa</option><option value="s___placa">Sem placa</option>{!!equipment[field.key] && !['c___placa','s___placa'].includes(equipment[field.key]) && <option value={equipment[field.key]}>Valor atual: {equipment[field.key]}</option>}</select>
            : 'multiline' in field ? <textarea id={`project-equipment-${field.key}`} value={equipment[field.key]} onChange={event => { setEquipment(current => ({ ...current, [field.key]: event.target.value })); setConfirmEquipment(false); }} />
            : <input id={`project-equipment-${field.key}`} value={equipment[field.key]} onChange={event => { setEquipment(current => ({ ...current, [field.key]: event.target.value })); setConfirmEquipment(false); }} />}
        </div>)}</div></fieldset>)}
        {project && equipmentSnapshot?.binding_state === 'linked' && !!changedEquipmentFields.length && <section className={equipmentStyles.summary} aria-label="Revisão das alterações técnicas">
          <h4>{changedEquipmentFields.length} {changedEquipmentFields.length === 1 ? 'alteração para conferir' : 'alterações para conferir'}</h4>
          <div className={equipmentStyles.tableHead} aria-hidden="true"><span>Campo</span><span>Atual</span><span>Após salvar</span></div>
          <div className={equipmentStyles.changes}>{changedEquipmentFields.map(key => <div key={key} className={equipmentStyles.change} data-equipment-change={key}>
            <strong>{equipmentFieldLabels[key]}</strong><span><small>Atual</small>{equipmentDisplayValue(key, equipmentSnapshot.equipment?.[key])}</span><span><small>Após salvar</small>{equipmentDisplayValue(key, proposedEquipment[key])}</span>
          </div>)}</div>
          <label className={equipmentStyles.confirmation}><input type="checkbox" checked={confirmEquipment} onChange={event => setConfirmEquipment(event.target.checked)} />Confirmo a alteração dos dados técnicos deste equipamento.</label>
        </section>}
      </>}</div></fieldset>
    <div className="form-actions"><span className="form-note">Informe ao menos o número ou o nome do projeto.</span><button type="button" className="button secondary" disabled={save.busy} onClick={() => window.location.assign(project ? `/projetos/${project.id}` : '/projetos')}>Voltar</button><button className="button" disabled={save.busy}>{save.busy ? 'Salvando…' : save.uncertain ? 'Tentar confirmar envio' : <><Icon name="check" size={16} />Salvar projeto</>}</button></div>
  </form>;
}

export type CellEditorProps = { projectId: string; allocation?: WebRow; cells: WebRow[]; forms: WebRow[]; users: WebRow[];
  destination?: string; disabled?: boolean; onInteractionChange?: (active: boolean) => void };
const formFingerprint = (form: HTMLFormElement) => JSON.stringify([...new FormData(form).entries()].map(([key, value]) => [key, typeof value === 'string' ? value : value.name]));

export function CellEditor({ projectId, allocation, cells, users, destination, disabled = false, onInteractionChange }: CellEditorProps) {
  const [open, setOpen] = useState(false), [dirty, setDirty] = useState(false), [saved, setSaved] = useState(false);
  const leaving = useRef(false), originalForm = useRef(''), resultId = useRef<string | null>(null);
  const target = projectRouteDestination(destination ?? `/projetos/${projectId}?tab=planejamento`, projectId);
  const save = useEngineeringSave<Record<string, unknown>>(async input => {
    const result = await planCell(input);
    if (result.ok) { resultId.current = result.data.id; leaving.current = true; setSaved(true); }
    return result;
  }, () => {
    if (allocation || !resultId.current) return target;
    const url = new URL(target, 'https://em.local');
    if (url.pathname === '/cronograma') { url.searchParams.set('project', projectId); url.searchParams.set('allocation', resultId.current); }
    else if (url.pathname === `/projetos/${projectId}`) { url.searchParams.set('allocation', resultId.current); url.hash = `celula-${resultId.current}`; }
    return `${url.pathname}${url.search}${url.hash}`;
  });
  const reopening = allocation?.status === 'finalizado';
  const locked = save.locked || saved;
  const captureForm = useCallback((form: HTMLFormElement | null) => { if (form) originalForm.current = formFingerprint(form); }, []);
  useEffect(() => { onInteractionChange?.(open || locked); }, [open, locked, onInteractionChange]);
  useEffect(() => {
    if (!dirty && !save.busy && !save.uncertain) return;
    const unload = (event: BeforeUnloadEvent) => { if (!leaving.current) { event.preventDefault(); event.returnValue = ''; } };
    const navigate = (event: MouseEvent) => {
      if (leaving.current || event.defaultPrevented || !(event.target instanceof Element)) return;
      const link = event.target.closest('a[href]'); if (!link || link.getAttribute('target') === '_blank') return;
      if (link.hasAttribute('data-engineering-reload') && save.stale && !save.busy && !save.uncertain) {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) leaving.current = true;
        return;
      }
      if (!window.confirm(save.uncertain ? 'O planejamento ainda não foi confirmado. Sair desta tela?' : 'Há alterações de planejamento não salvas. Sair sem salvar?')) { event.preventDefault(); event.stopPropagation(); }
      else leaving.current = true;
    };
    window.addEventListener('beforeunload', unload); document.addEventListener('click', navigate, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', navigate, true); };
  }, [dirty, save.busy, save.uncertain, save.stale]);
  const submit = (form: HTMLFormElement) => {
    if (save.uncertain) { save.retry(); return; }
    if (disabled || locked) return;
    if (reopening && allocation) {
      void save.send({ submissionId: crypto.randomUUID(), projeto_id: projectId, celula_id: allocation.celula_id,
        expected_updated_at: allocation.updated_at, changes: { status: 'para_execu__o' } });
      return;
    }
    const data = new FormData(form); const changes: Record<string, unknown> = { bloqueada: data.get('bloqueada'), motivo_bloqueio: nullable(data, 'motivo_bloqueio'), motivo_atraso: nullable(data, 'motivo_atraso'), observacao: nullable(data, 'observacao') };
    const owner = nullable(data, 'responsavel_id');
    if (owner !== (allocation?.responsavel_id ?? null)) changes.responsavel_id = owner;
    if (!allocation || String(data.get('status') || '') !== allocation.status) changes.status = String(data.get('status') || '');
    if (!allocation) changes.visibilidade = data.get('visibilidade') === 'on';
    for (const key of ['data_inicio', 'data_limite']) if (!allocation || String(data.get(key) || '') !== inputDay(allocation[key])) changes[key] = day(data.get(key));
    const hours = data.get('horas_previstas'); changes.horas_previstas = hours ? Number(hours) : null;
    if (!allocation || String(data.get('prioridade') || '') !== (allocation.prioridade || '')) changes.prioridade = nullable(data, 'prioridade');
    void save.send({ submissionId: crypto.randomUUID(), projeto_id: projectId, celula_id: allocation?.celula_id || String(data.get('celula_id')), expected_updated_at: allocation?.updated_at ?? null, changes });
  };
  if (allocation?.retirada === true) return null;
  if (!open) return <button type="button" className={`button small ${allocation ? 'secondary' : ''}`} disabled={disabled || locked} onClick={() => { setDirty(false); setOpen(true); }}><Icon name={allocation ? 'edit' : 'plus'} size={14} />{reopening ? 'Reabrir célula' : allocation ? 'Planejar' : 'Alocar célula'}</button>;
  return <div className="cell-editor" style={{ border: '1px solid #e8ebf0', background: '#fff', borderRadius: 8, padding: 23, margin: '18px 0' }}><h3 style={{ fontSize: 15, marginBottom: 20 }}>{allocation ? cells.find(cell => cell.id === allocation.celula_id)?.nome : 'Alocar célula no projeto'}</h3><form ref={captureForm} onChange={event => setDirty(formFingerprint(event.currentTarget) !== originalForm.current)} onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
    <EngineeringSaveNotice state={save} reload={target} />{saved && <p className="notice success" role="status">Planejamento confirmado. Atualizando a célula…</p>}<fieldset disabled={disabled || locked} style={{ border: 0, margin: 0, padding: 0 }}>{reopening ? <p className="notice">Confirme a reabertura para voltar à execução com os formulários e fotos existentes.</p> : <div className="form-grid">
      {!allocation && <div className="field span-all"><label htmlFor="new_cell">Célula *</label><select id="new_cell" name="celula_id" required><option value="">Selecione a célula</option>{cells.map(cell => <option key={cell.id} value={cell.id}>{cell.nome}</option>)}</select></div>}
      <div className="field"><label>Status da célula *<select aria-label="Status da célula" name="status" required defaultValue={allocation?.status || 'pendente'}>{allocation?.status && !allocationStatusOptions(true).some(status => status === allocation.status) && <option value={allocation.status}>Valor atual: {allocation.status}</option>}{allocationStatusOptions(!!allocation).map(status => <option key={status} value={status}>{cellStatusLabels[status]}</option>)}</select></label></div>
      <div className="field"><label>Início previsto<input aria-label="Início previsto da célula" type="date" name="data_inicio" defaultValue={inputDay(allocation?.data_inicio)} /></label></div>
      <div className="field"><label>Prazo da célula<input aria-label="Prazo da célula" type="date" name="data_limite" defaultValue={inputDay(allocation?.data_limite)} /></label></div>
      <div className="field"><label>Responsável<select aria-label="Responsável da célula" name="responsavel_id" defaultValue={allocation?.responsavel_id || ''}><option value="">Não definido</option>{allocation?.responsavel_id && !users.some(user => user.id === allocation.responsavel_id) && <option value={allocation.responsavel_id}>Responsável atual · vínculo anterior</option>}{users.filter(user => user.status === 'ativo' || user.id === allocation?.responsavel_id).map(user => <option key={user.id} value={user.id}>{user.nome}</option>)}</select></label></div>
      <div className="field"><label>Horas previstas<input aria-label="Horas previstas" type="number" name="horas_previstas" min="0" max="1000000" step="0.01" defaultValue={allocation?.horas_previstas ?? ''} /></label></div>
      <div className="field"><label>Prioridade<select aria-label="Prioridade da célula" name="prioridade" defaultValue={allocation?.prioridade || ''}><option value="">Sem prioridade</option>{planningPriorities.map(priority => <option key={priority} value={priority}>{planningPriorityLabels[priority]}</option>)}</select></label></div>
      <div className="field"><label>Bloqueio de execução<select aria-label="Bloqueio de execução" name="bloqueada" defaultValue={allocation?.bloqueada || 'n_o'}><option value="n_o">Sem bloqueio</option><option value="sim">Bloqueada</option></select></label></div>
      <div className="field"><label>Motivo do bloqueio<input aria-label="Motivo do bloqueio" name="motivo_bloqueio" maxLength={5000} defaultValue={allocation?.motivo_bloqueio || ''} /></label></div>
      <div className="field"><label>Motivo do atraso<input aria-label="Motivo do atraso" name="motivo_atraso" maxLength={5000} defaultValue={allocation?.motivo_atraso || ''} /></label></div>
      {!allocation && <label className="check-label span-all"><input type="checkbox" name="visibilidade" defaultChecked />Disponibilizar esta célula no aplicativo dos operadores autorizados</label>}
      <div className="field span-all"><label>Observação<textarea aria-label="Observação do planejamento" name="observacao" maxLength={10000} defaultValue={allocation?.observacao || ''} /></label></div>
      <p className="form-note span-all">{allocation ? <a className="text-link" href={`/projetos/${projectId}?tab=roteiro&route_allocation=${allocation.id}#configuracao-roteiro`}>Configurar fotos, formulários e aprovações no Roteiro</a> : 'Após alocar, configure fotos, formulários e aprovações na aba Roteiro do projeto.'}</p>
    </div>}</fieldset><div className="form-actions"><button className="button secondary" type="button" disabled={locked} onClick={() => { setDirty(false); setOpen(false); }}>Cancelar</button><button className="button" disabled={save.busy || save.stale || save.unauthorized || saved || disabled}>{save.busy ? 'Salvando…' : save.uncertain ? 'Tentar confirmar envio' : reopening ? 'Confirmar reabertura' : 'Salvar planejamento'}</button></div>
  </form></div>;
}
