'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { OperationPhotoInput } from './operation-photo-input';
import { OperationPhotoPreview } from './operation-project-activity';
import s from './operation.module.css';

export type EvidenceValue = File | { slot: number } | null;

export function FormEvidenceField({ kind, values, setValues, endpoint, disabled, preparing }: {
  kind: 'photo' | 'pair' | 'signature'; values: EvidenceValue[]; setValues(values: EvidenceValue[]): void;
  endpoint: string | null; disabled: boolean; preparing(key: string, busy: boolean): void;
}) {
  if (kind === 'signature') return <SignatureField value={values[0] ?? null} disabled={disabled} endpoint={endpoint}
    onChange={value => setValues(value ? [value] : [])} onBusy={busy => preparing('assinatura', busy)} />;
  const slots = kind === 'pair' ? [values[0] ?? null, values[1] ?? null] : [...values, null];
  function change(index: number, value: EvidenceValue) {
    const next = [...slots];
    next[index] = value;
    setValues(kind === 'pair' ? next : next.filter(Boolean));
  }
  return <div className={s.formEvidence}>
    {slots.map((value, index) => {
      const label = kind === 'pair' ? index === 0 ? 'Antes' : 'Depois' : value ? `Foto ${index + 1}` : 'Adicionar foto';
      return <fieldset key={index} className={s.answerFields} aria-label={label}>
        <legend>{label}</legend>
        {value && !(value instanceof File) && endpoint ? <>
          <OperationPhotoPreview endpoint={`${endpoint}/${value.slot}`} label={label} />
          {!disabled && <button className={s.secondaryButton} type="button" onClick={() => change(index, null)}>Remover foto registrada</button>}
        </> : null}
        <OperationPhotoInput file={value instanceof File ? value : null} disabled={disabled} onChange={next => change(index, next)}
          onPreparing={busy => preparing(String(index), busy)} />
      </fieldset>;
    })}
  </div>;
}

function SignatureField({ value, endpoint, disabled, onChange, onBusy }: {
  value: EvidenceValue; endpoint: string | null; disabled: boolean; onChange(value: File | null): void; onBusy(busy: boolean): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const pointer = useRef<number | null>(null);
  const [ink, setInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!(value instanceof File)) { setPreview(''); return; }
    const url = URL.createObjectURL(value);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  function clear() {
    const element = canvas.current;
    if (element) {
      const context = element.getContext('2d');
      if (context) {
        context.fillStyle = 'white';
        context.fillRect(0, 0, element.width, element.height);
      }
    }
    pointer.current = null;
    setError('');
    setInk(false);
  }
  function draw(event: PointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget, context = target.getContext('2d'), bounds = target.getBoundingClientRect();
    if (!context || !bounds.width || !bounds.height || disabled || saving) return;
    const x = (event.clientX - bounds.left) * target.width / bounds.width;
    const y = (event.clientY - bounds.top) * target.height / bounds.height;
    if (event.type === 'pointerdown') {
      if (pointer.current !== null || event.button !== 0) return;
      target.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      context.beginPath();
      context.strokeStyle = '#142030';
      context.lineWidth = 5;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.moveTo(x, y);
      context.lineTo(x + 0.1, y + 0.1);
      context.stroke();
      setInk(true);
    } else if (pointer.current === event.pointerId) {
      context.lineTo(x, y);
      context.stroke();
    }
  }
  async function save() {
    if (!canvas.current || !ink || saving) return;
    setSaving(true);
    onBusy(true);
    try {
      const png = await new Promise<Blob | null>(resolve => canvas.current!.toBlob(resolve, 'image/png'));
      if (!png || png.type !== 'image/png') throw new Error();
      onChange(new File([png], 'assinatura.png', { type: png.type }));
      modal.current?.close();
    } catch { setError('Não foi possível preparar a assinatura. Tente novamente.'); }
    finally { setSaving(false); onBusy(false); }
  }
  return <div className={s.formEvidence}>
    {preview ? <img className={s.signaturePreview} src={preview} alt="Prévia da assinatura" />
      : value && endpoint ? <OperationPhotoPreview endpoint={`${endpoint}/assinatura`} label="Assinatura registrada" actionLabel="Ampliar assinatura" /> : null}
    <div className={s.row}>
      <button className={s.secondaryButton} type="button" disabled={disabled} onClick={() => { clear(); modal.current?.showModal(); }}>
        {value ? 'Refazer assinatura' : 'Assinar'}
      </button>
      {value && <button className={s.secondaryButton} type="button" disabled={disabled} onClick={() => onChange(null)}>Remover assinatura</button>}
    </div>
    <dialog ref={modal} aria-label="Assinar" className={s.selectionDialog}>
      <div className={s.selectionPicker}>
        <h3>Assine no espaço abaixo</h3>
        <canvas className={s.signaturePad} ref={canvas} width={1000} height={440} aria-label="Área de assinatura" onPointerDown={draw}
          onPointerMove={draw} onLostPointerCapture={() => { pointer.current = null; }} />
        {error && <p role="alert" className={s.errorNotice}>{error}</p>}
        <div className={s.row}>
          <button className={s.secondaryButton} type="button" disabled={saving} onClick={clear}>Limpar</button>
          <button className={s.secondaryButton} type="button" disabled={saving} onClick={() => modal.current?.close()}>Cancelar</button>
          <button className={s.primaryButton} type="button" disabled={!ink || saving} onClick={() => void save()}>Salvar assinatura</button>
        </div>
      </div>
    </dialog>
  </div>;
}
