'use client';
import { displayProjectNumber, projectNumberSearch } from '@/shared/project-number';

import { useCallback, useEffect, useRef, useState } from 'react';
import { executionInputInstant, executionSaoPauloInput } from '@/components/web/execution-model';
import { RECEIVING_PHOTO_TITLES, RECEIVING_PLATE, RECEIVING_STEPS, receivingPhotoTitle } from '@/shared/operation-receiving';
import type { BrowserReceivingReceipt, ReceivingChoice, ReceivingProject } from '@/server/operation/receiving-plan';
import { OperationPhotoInput } from './operation-photo-input';
import { OperationPhotoPreview } from './operation-project-activity';
import { OperationProjectQr } from './operation-project-qr';
import { prepareReceiving, receivingInput, receivingRequest, ReceivingProblem, sendReceiving,
  type LocalPhoto, type ReceivingInput, type SavedReceiving } from './operation-receiving-flow';
import s from './operation.module.css';

type Setup = { protocol: string; receivedAt: string; draft: SavedReceiving | null;
  project: ReceivingProject | null; customer: ReceivingChoice | null; reserved: boolean };
type Mode = 'with' | 'without';
type Lookup = { clients: ReceivingChoice[]; projects: ReceivingProject[] };
const messages: Record<string, string> = {
  session: 'Identifique novamente o mesmo operador e volte para retentar.',
  forbidden: 'O projeto, o cliente ou o arquivo está fora do acesso deste operador.',
  missing: 'O projeto ou o recebimento está indisponível.',
  conflict: 'O rascunho mudou no banco. Confira a versão antes de continuar.',
  invalid: 'O servidor pediu a conferência dos campos ou dos arquivos.',
  format: 'Selecione um arquivo PDF, JPG ou PNG válido.',
  tooLarge: 'O arquivo excedeu o limite de tamanho.',
  unavailable: 'O servidor ainda não confirmou. Mantenha a tela aberta e tente a mesma operação.',
};
const receiptDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const projectLabel = (project: ReceivingProject) => displayProjectNumber(project.number) || project.name || 'Projeto da etiqueta';
const issue = (error: unknown) => error instanceof ReceivingProblem ? error.status : 'unavailable';

export function OperationReceivingWizard({ setup }: { setup: Setup }) {
  const [form, setForm] = useState<ReceivingInput>(() => setup.draft ? receivingInput(setup.draft) : {
    protocol: setup.protocol, revision: 0, step: 0, projectId: null, customerId: '', arrival: setup.receivedAt,
    invoice: '', description: '', plate: '', events: '', document: null, photos: [],
  });
  const [mode, setMode] = useState<Mode | null>(() => setup.draft ? setup.project ? 'with' : 'without' : null);
  const [project, setProject] = useState(setup.project);
  const [customer, setCustomer] = useState(setup.customer);
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [clients, setClients] = useState<ReceivingChoice[] | null>(null);
  const [projects, setProjects] = useState<ReceivingProject[] | null>(null);
  const [searching, setSearching] = useState<'client' | 'project' | null>(null);
  const [media, setMedia] = useState<string | null>(null);
  const [progress, setProgress] = useState('');
  const [problem, setProblem] = useState('');
  const [warning, setWarning] = useState('');
  const [saved, setSaved] = useState(!!setup.draft);
  const [opened, setOpened] = useState(false);
  const [receipt, setReceipt] = useState<BrowserReceivingReceipt | null>(null);
  const pending = useRef<Awaited<ReturnType<typeof prepareReceiving>> | null>(null);
  const inFlight = useRef(false);
  const steps = useRef<HTMLDivElement>(null);
  const locked = !!progress || !!pending.current || !!media;
  const localArrival = executionSaoPauloInput(form.arrival);
  const [day = '', time = ''] = localArrival.split('T');
  const [arrivalDraft, setArrivalDraft] = useState({ day, time });
  const photos = form.photos.filter(item => !!item.file);
  const preview = (slot: string) => `/operacao/recebimento/arquivo/${form.protocol}?item=${encodeURIComponent(slot)}`;

  useEffect(() => {
    if (!pending.current) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [progress, problem]);

  function update(patch: Partial<ReceivingInput>) {
    setForm(previous => ({ ...previous, ...patch }));
    setSaved(false);
    setWarning('');
  }
  function arrival(value: typeof arrivalDraft) {
    setArrivalDraft(value);
    update({ arrival: executionInputInstant(`${value.day}T${value.time}`) ?? '' });
  }
  function selectProject(next: ReceivingProject) {
    setProject(next);
    setCustomer(next.client_id && next.client ? { id: next.client_id, name: next.client } : customer);
    update({ projectId: next.id, customerId: next.client_id || form.customerId, description: form.description || next.equipment || '' });
  }
  const searchOrder = useCallback(async (value: string) => {
    const query = projectNumberSearch(value);
    if (!query) return;
    setProjectSearch(query);
    setSearching('project');
    setProblem('');
    try { setProjects((await receivingRequest<Lookup>('buscar', { kind: 'project', query })).projects); }
    catch (error) { setProblem(issue(error)); }
    finally { setSearching(null); }
  }, []);
  async function searchCustomers(value: string) {
    setEditingCustomer(true);
    setSearching('client');
    setProblem('');
    try { setClients((await receivingRequest<Lookup>('buscar', { kind: 'clients', query: value.trim() })).clients); }
    catch (error) { setProblem(issue(error)); }
    finally { setSearching(null); }
  }
  function firstProblem() {
    if (mode === 'with' && !form.projectId) return 'Selecione a OS do equipamento.';
    if (!customer || form.customerId !== customer.id) return 'Selecione o cliente.';
    if (!form.arrival) return 'Informe uma data e uma hora de chegada válidas.';
    return '';
  }
  function go(step: number) {
    setProblem('');
    setWarning('');
    if (step > form.step) {
      const error = firstProblem() || (step === 2 && !photos.length ? 'Registre ao menos uma foto de recebimento.' : '');
      if (error) { setWarning(error); return; }
    }
    setForm(previous => ({ ...previous, step }));
    steps.current?.scrollIntoView({ block: 'start' });
  }
  function replacePhoto(key: string, change: Partial<LocalPhoto>) {
    update({ photos: form.photos.map(item => item.key === key ? { ...item, ...change } : item) });
  }
  async function send(intent: 'draft' | 'submit') {
    if (inFlight.current || media) return;
    if (!pending.current) {
      const error = firstProblem() || (intent === 'submit' && !photos.length ? 'Registre ao menos uma foto de recebimento.' : '');
      if (error) { setWarning(error); return; }
    }
    inFlight.current = true;
    setWarning('');
    setProblem('');
    setProgress('Preparando recebimento…');
    try {
      pending.current ??= await prepareReceiving(form, intent);
      const result = await sendReceiving(pending.current, setProgress, () => setOpened(true));
      if ('receipt' in result) setReceipt(result.receipt);
      else { setForm(receivingInput(result.draft)); setSaved(true); }
      pending.current = null;
    } catch (error) {
      const status = issue(error);
      if (!pending.current?.ticket && status !== 'unavailable' && status !== 'session') pending.current = null;
      setProblem(status);
    } finally {
      inFlight.current = false;
      setProgress('');
    }
  }

  if (setup.reserved) return <p className={s.errorNotice} role="alert">
    Há um rascunho com dados que precisam ser conferidos no Android. Retome o protocolo {setup.protocol} no dispositivo de origem.
  </p>;
  if (receipt) return <section className={s.card} role="status" aria-label="Recebimento concluído">
    <h2>Recebimento confirmado</h2>
    <p>O registro e os anexos foram confirmados em Recebimentos no portal EM.</p>
    <p className={s.statusProtocol}>Protocolo {receipt.protocol}</p>
    <a className={s.secondaryButton} href="/operacao/recebimento">Iniciar outro recebimento</a>
  </section>;
  if (!mode) return <section className={s.card} aria-label="Tipo de recebimento">
    <h2>O equipamento já tem OS?</h2>
    <button type="button" className={s.primaryButton} onClick={() => setMode('with')}>Recebimento com OS</button>
    <button type="button" className={s.secondaryButton} onClick={() => {
      setProject(null);
      update({ projectId: null });
      setMode('without');
    }}>Recebimento sem OS</button>
  </section>;

  return <>
    <div ref={steps} className={s.receivingSteps}>
      <ol aria-label="Etapas do recebimento">{RECEIVING_STEPS.map((title, index) => <li key={title}
        aria-current={form.step === index ? 'step' : undefined} data-reached={form.step >= index}>{index + 1}. {title}</li>)}</ol>
      <div className={s.row}><h2 className={s.heading}>{RECEIVING_STEPS[form.step]}</h2>
        {saved && <span className={s.badge} role="status">Salvo no banco</span>}</div>
    </div>
    {form.step === 0 && <fieldset className={s.card} disabled={locked} aria-label="Dados de chegada">
      {mode === 'with' && <div className={s.receivingGroup}>
        {project ? <><strong>{projectLabel(project)}</strong>
          {project.equipment && <p className={s.muted}>{project.equipment}</p>}
          {!setup.project && <button type="button" className={s.secondaryButton} onClick={() => { setProject(null); update({ projectId: null }); }}>Trocar OS</button>}
        </> : <>
          <label className={s.field}>Número da OS ou código da etiqueta
            <input value={projectSearch} maxLength={100} onChange={event => setProjectSearch(event.target.value)} />
          </label>
          <button type="button" className={s.secondaryButton} disabled={!!searching || !projectSearch.trim()}
            onClick={() => void searchOrder(projectSearch)}>Buscar OS</button>
          <OperationProjectQr onRead={searchOrder} />
          {searching === 'project' && <p role="status">Consultando OS…</p>}
          {projects?.length === 0 && !searching && <p className={s.notice}>Nenhuma OS disponível para este operador.</p>}
          {projects?.map(item => <button key={item.id} type="button" className={s.secondaryButton}
            onClick={() => selectProject(item)}>{projectLabel(item)}{item.client ? ` · ${item.client}` : ''}</button>)}
        </>}
      </div>}
      <div className={s.receivingGroup}>
        <strong>Cliente *</strong>
        {customer && <p>{customer.name}</p>}
        <button type="button" className={s.secondaryButton} disabled={!!searching} aria-expanded={editingCustomer}
          onClick={() => editingCustomer ? setEditingCustomer(false) : void searchCustomers('')}>{editingCustomer ? 'Fechar seleção de cliente' : customer ? 'Trocar cliente' : 'Selecionar cliente'}</button>
        {editingCustomer && <>
          <label className={s.field}>Buscar cliente<input type="search" value={customerSearch} maxLength={100}
            onChange={event => setCustomerSearch(event.target.value)} /></label>
          <button type="button" className={s.secondaryButton} disabled={!!searching} onClick={() => void searchCustomers(customerSearch)}>Pesquisar cliente</button>
          {searching === 'client' && <p role="status">Consultando clientes…</p>}
          {clients?.length === 0 && !searching && <p className={s.notice}>Nenhum cliente encontrado na oficina.</p>}
          <div className={s.receivingChoices}>{clients?.map(item => <button type="button" key={item.id} className={s.secondaryButton}
            onClick={() => { setCustomer(item); setEditingCustomer(false); update({ customerId: item.id }); }}>{item.name}</button>)}</div>
        </>}
      </div>
      <div className={s.receivingGroup}>
        <strong>Chegada do equipamento *</strong>
        <div className={s.receivingDates}>
          <label className={s.field}>Data<input type="date" value={arrivalDraft.day} onChange={event => arrival({ ...arrivalDraft, day: event.target.value })} /></label>
          <label className={s.field}>Hora<input type="time" value={arrivalDraft.time} onChange={event => arrival({ ...arrivalDraft, time: event.target.value })} /></label>
        </div>
      </div>
      <label className={s.field}>Número da nota fiscal<input value={form.invoice} maxLength={180} onChange={event => update({ invoice: event.target.value })} /></label>
      <div className={s.receivingGroup}>
        <label className={s.field}>Arquivo da nota fiscal
          <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 20 * 1024 * 1024) {
              setWarning('Selecione PDF, JPG ou PNG de até 20 MB.'); return;
            }
            update({ document: file });
          }} />
        </label>
        <p className={s.muted}>PDF, JPG ou PNG · até 20 MB</p>
        {form.document === 'retained' && <a className={s.secondaryButton} href={preview('nota-fiscal')} target="_blank" rel="noreferrer">Consultar arquivo anexado</a>}
        {form.document instanceof File && <p>{form.document.name}</p>}
        {form.document && <button type="button" className={s.secondaryButton} onClick={() => update({ document: null })}>Remover arquivo</button>}
      </div>
      <label className={s.field}>Descrição do equipamento<textarea value={form.description} maxLength={5000} onChange={event => update({ description: event.target.value })} /></label>
      <label className={s.field}>Placa do motor<select value={form.plate} onChange={event => update({ plate: event.target.value as ReceivingInput['plate'] })}>
        {RECEIVING_PLATE.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      </label>
      <label className={s.field}>Eventualidades na chegada<textarea value={form.events} maxLength={5000} onChange={event => update({ events: event.target.value })} /></label>
    </fieldset>}
    {form.step === 1 && <>
      <p className={s.notice}>Registre pelo menos uma foto. Use os títulos cadastrados. O comentário é opcional.</p>
      <div className={s.cards}>{RECEIVING_PHOTO_TITLES.map(title => {
        const items = form.photos.filter(photo => photo.type === title.value);
        const count = items.filter(photo => photo.file).length;
        return <section key={title.value} className={s.card} aria-label={title.label}>
          <div className={s.row}><h3>{title.label}</h3><span className={s.badge}>{count} {count === 1 ? 'foto' : 'fotos'}</span></div>
          {items.map(item => <fieldset className={s.receivingGroup} key={item.key} disabled={!!progress || !!pending.current}>
            {item.file === 'retained' ? <OperationPhotoPreview endpoint={preview(item.key)} label={title.label} />
              : <OperationPhotoInput file={item.file} disabled={!!progress || !!pending.current || (!!media && media !== item.key)}
                onChange={file => replacePhoto(item.key, { file })} onPreparing={busy => setMedia(busy ? item.key : null)} />}
            <label className={s.field}>Comentário da foto<textarea value={item.comment} maxLength={2000} disabled={locked}
              onChange={event => replacePhoto(item.key, { comment: event.target.value })} /></label>
            <button type="button" className={s.secondaryButton} disabled={locked}
              onClick={() => update({ photos: form.photos.filter(photo => photo.key !== item.key) })}>{item.file ? 'Excluir foto do recebimento' : 'Cancelar inclusão'}</button>
          </fieldset>)}
          {!items.some(item => !item.file) && <button type="button" className={s.secondaryButton} disabled={locked || form.photos.length >= 50}
            onClick={() => update({ photos: [...form.photos, { key: crypto.randomUUID(), type: title.value, comment: '', file: null }] })}>
            {count ? 'Adicionar outra foto' : 'Adicionar foto'}
          </button>}
        </section>;
      })}</div>
    </>}
    {form.step === 2 && <section className={s.card}>
      <h3>{customer?.name}</h3>
      {project && <p>{projectLabel(project)}</p>}
      <p>Chegada · {form.arrival ? receiptDate.format(Date.parse(form.arrival)) : 'Data indisponível'}</p>
      <p>Nota fiscal · {form.invoice || 'Não informada'}</p>
      <p>Arquivo da NF · {form.document ? 'Anexado' : 'Não anexado'}</p>
      {form.description && <p>{form.description}</p>}
      <p>Placa do motor · {RECEIVING_PLATE.find(option => option.value === form.plate)?.label}</p>
      {form.events && <p>Eventualidades · {form.events}</p>}
      <h3>{photos.length} {photos.length === 1 ? 'foto anexada' : 'fotos anexadas'}</h3>
      <ol>{photos.map(photo => <li key={photo.key}>{receivingPhotoTitle(photo.type)}{photo.comment && ` · ${photo.comment}`}</li>)}</ol>
      <p className={s.notice}>A abertura aparece em Recebimentos assim que o banco confirmar. Em seguida, o sistema envia os anexos e confirma a conclusão.</p>
    </section>}
    {opened && <p className={s.notice} role="status">Abertura confirmada no portal. Aguarde a conclusão dos anexos.</p>}
    {progress && <p className={s.notice} role="status">{progress}</p>}
    {(warning || problem) && <p className={s.errorNotice} role="alert">{warning || messages[problem] || messages.unavailable}</p>}
    <div className={s.row}>
      {problem === 'session' && <a className={s.secondaryButton} href="/operacao/login" target="_blank" rel="noreferrer">Identificar em nova aba</a>}
      {pending.current && !progress ? <button type="button" className={s.primaryButton} onClick={() => void send(pending.current!.proposal.intent)}>Tentar a mesma operação</button>
        : <>
          <button type="button" className={s.secondaryButton} disabled={locked || (form.step === 0 && form.revision > 0)}
            onClick={() => form.step > 0 ? go(form.step - 1) : setMode(null)}>Voltar</button>
          <button type="button" className={s.secondaryButton} disabled={locked} onClick={() => void send('draft')}>Salvar rascunho</button>
          <button type="button" className={s.primaryButton} disabled={locked} onClick={() => form.step < 2 ? go(form.step + 1) : void send('submit')}>
            {form.step === 0 ? 'Continuar para fotos' : form.step === 1 ? 'Conferir recebimento' : 'Solicitar abertura'}
          </button>
        </>}
    </div>
  </>;
}
