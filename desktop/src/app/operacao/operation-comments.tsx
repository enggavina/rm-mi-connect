'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { date } from '@/components/web/ui';
import type { commentTimeline } from '@/server/operation/project-activity';
import s from './operation.module.css';

const messages = {
  session: 'Identifique novamente o mesmo operador e volte para tentar o mesmo envio.',
  forbidden: 'O acesso à célula ou a identidade do operador mudou. Confira a seleção antes de enviar.',
  missing: 'O projeto deixou de estar disponível nesta célula.',
  invalid: 'Revise o comentário de até 10000 caracteres.',
  conflict: 'Este protocolo já está associado a outro envio.',
  unavailable: 'O envio ainda não foi confirmado. Mantenha a página aberta e tente o mesmo envio.',
};
type Problem = keyof typeof messages;
type Receipt = { commentId: string; protocol: string; author: string };

export function OperationComments({ endpoint, proof, timeline }: {
  endpoint: string; proof: string; timeline: ReturnType<typeof commentTimeline>;
}) {
  const router = useRouter();
  const input = useRef<HTMLTextAreaElement>(null);
  const sending = useRef(false);
  const payload = useRef<string | null>(null);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || receipt || !text.trim()) return;
    const submission = payload.current ?? JSON.stringify({ proof, protocol: crypto.randomUUID(), text: text.trim() });
    payload.current = submission;
    sending.current = true;
    setPending(true);
    setProblem(null);
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: submission, redirect: 'error',
        signal: AbortSignal.timeout(35_000) });
      const data = await response.json();
      if (response.ok && data.status === 'ok' && data.protocol === JSON.parse(submission).protocol
        && typeof data.commentId === 'string' && typeof data.author === 'string') {
        setReceipt(data);
        router.refresh();
      } else {
        setProblem(Object.hasOwn(messages, data.status) ? data.status : 'unavailable');
        if (data.status === 'invalid') payload.current = null;
      }
    } catch {
      setProblem('unavailable');
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  function startAnother() {
    payload.current = null;
    setReceipt(null);
    setProblem(null);
    setText('');
    requestAnimationFrame(() => input.current?.focus());
  }

  const preview = receipt && !timeline.some(comment => comment.id === receipt.commentId);
  return <>
    <section className={s.card}>
      <h2>Novo comentário</h2>
      {receipt ? <>
        <p role="status" className={s.notice}>Seu comentário foi confirmado no banco.</p>
        <p className={s.muted}>Protocolo: <code>{receipt.protocol}</code></p>
        <button className={s.primaryButton} type="button" onClick={startAnother}>Escrever outro comentário</button>
      </> : <form className={s.loginForm} onSubmit={send} aria-busy={pending}>
        <label className={s.field}>Comentário
          <textarea ref={input} rows={4} required maxLength={10000} value={text}
            readOnly={pending || !!payload.current} onChange={event => setText(event.target.value)} />
        </label>
        <p className={s.muted}>{text.length}/10000 caracteres</p>
        {problem && <p role="alert" className={s.errorNotice}>{messages[problem]}</p>}
        {problem === 'session' && <a className={s.secondaryButton} href="/operacao/login" target="_blank" rel="noreferrer">
          Renovar acesso em outra aba
        </a>}
        <button className={s.primaryButton} type="submit" disabled={pending || !text.trim() ||
          problem === 'forbidden' || problem === 'missing' || problem === 'conflict'}>
          {pending ? 'Enviando comentário…' : payload.current ? 'Tentar o mesmo envio' : 'Salvar comentário'}
        </button>
      </form>}
    </section>
    <section aria-labelledby="operation-comments-history" className={s.commentHistory}>
      <h2 id="operation-comments-history">Histórico da célula</h2>
      {preview && <article className={s.card}>
        <p className={s.commentText}>{text.trim()}</p><p className={s.muted}>{receipt.author} · Confirmado no banco</p>
      </article>}
      {!preview && !timeline.length && <p className={s.notice}>Nenhum comentário confirmado para esta célula no projeto.</p>}
      {timeline.map(comment => <article key={comment.id} className={s.card}>
        <p className={s.commentText}>{comment.text}</p>
        <p className={s.muted}>{comment.author} · {date(comment.at, true)}</p>
      </article>)}
    </section>
  </>;
}
