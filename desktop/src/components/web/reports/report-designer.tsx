'use client';

import { useEffect, useRef, useState } from 'react';
import { reportDefinitionSchema, type ReportDefinition } from '@/server/reports/definition';
import { ReportLayoutEditor } from './report-layout-editor';
import s from './report-designer.module.css';

export function ReportDesigner({ initial, draftKey }: { initial: ReportDefinition; draftKey: string }) {
  const [definition, setDefinition] = useState(initial);
  const [editable, setEditable] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [pdf, setPdf] = useState<string>();
  const [status, setStatus] = useState<{ message: string; error?: boolean }>();
  const previewRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        setDefinition(reportDefinitionSchema.parse(JSON.parse(saved)));
        setStatus({ message: 'Rascunho local restaurado.' });
      }
    } catch {
      setStatus({ message: 'O navegador não conseguiu restaurar o rascunho local.', error: true });
    }
    setEditable(true);
    return () => previewRequest.current?.abort();
  }, [draftKey]);

  useEffect(() => () => {
    if (pdf) URL.revokeObjectURL(pdf);
  }, [pdf]);

  function saveDraft() {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(reportDefinitionSchema.parse(definition)));
      setStatus({ message: 'Rascunho salvo nesta aba.' });
    } catch {
      setStatus({ message: 'Não foi possível salvar o rascunho neste navegador.', error: true });
    }
  }

  async function generatePreview() {
    if (previewRequest.current) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    setLoadingPreview(true);
    setStatus(undefined);
    setPdf(undefined);
    try {
      const response = await fetch('/api/reports/lab/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(definition),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || 'Não foi possível gerar a prévia.');
      }
      setPdf(URL.createObjectURL(await response.blob()));
      setStatus({ message: 'Prévia gerada com dados de demonstração.' });
    } catch (error) {
      if (!controller.signal.aborted) setStatus({ message: error instanceof Error ? error.message : 'Não foi possível gerar a prévia.', error: true });
    } finally {
      previewRequest.current = null;
      if (!controller.signal.aborted) setLoadingPreview(false);
    }
  }

  return <section className={`panel ${s.panel}`} aria-label="Editor do modelo de relatório">
    <div className={s.actions}>
      <button type="button" className="button secondary" disabled={!editable} onClick={saveDraft}>Salvar rascunho</button>
      <button type="button" className="button" disabled={!editable || loadingPreview} onClick={generatePreview}>
        {loadingPreview ? 'Gerando prévia…' : 'Gerar prévia PDF'}
      </button>
      {pdf && <>
        <a className="button secondary" href={pdf} target="_blank" rel="noopener noreferrer">Ver prévia</a>
        <a className="button secondary" href={pdf} download="previa.pdf">Baixar prévia</a>
      </>}
    </div>
    {status && <p className={s.status} role={status.error ? 'alert' : 'status'}>{status.message}</p>}
    {editable && <ReportLayoutEditor value={definition} onChange={setDefinition} />}
  </section>;
}
