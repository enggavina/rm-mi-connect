'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../operation.module.css';

export function OperationLoginForm({ step, error }: { step: 'device' | 'operator'; error?: string }) {
  const [pending, setPending] = useState(false);
  const [valid, setValid] = useState<boolean | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const device = step === 'device';

  useEffect(() => {
    function updateValidity() {
      setValid(form.current?.matches(':valid') ?? true);
    }
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      submitting.current = false;
      setPending(false);
      updateValidity();
    }
    updateValidity();
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    if (submitting.current) { event.preventDefault(); return; }
    submitting.current = true;
    setPending(true);
  }

  const label = device ? (pending ? 'Entrando…' : 'Entrar') : (pending ? 'Validando operador…' : 'Escolher minha célula');
  return <form method="post" action={device ? '/operacao/login/entrar' : '/operacao/login/identificar'}
    ref={form} className={styles.loginForm} onSubmit={submit} aria-busy={pending}
    onInput={event => setValid(event.currentTarget.matches(':valid'))}>
      {device ? <>
        <label className={styles.field} htmlFor="em-operacao-email">E-mail
          <input id="em-operacao-email" name="email" type="email" autoComplete="username"
            autoCapitalize="none" placeholder="seu e-mail de acesso" required maxLength={254} />
        </label>
        <label className={styles.field} htmlFor="em-operacao-senha">Senha
          <input id="em-operacao-senha" name="password" type="password" autoComplete="current-password" required maxLength={1024} />
        </label>
      </> : <>
        <label className={styles.field} htmlFor="em-operacao-matricula">Matrícula
          <input id="em-operacao-matricula" name="matricula" autoCapitalize="none" autoComplete="off"
            spellCheck={false} placeholder="Sua matrícula" required maxLength={80} />
        </label>
        <label className={styles.field} htmlFor="em-operacao-palavra">Palavra-chave
          <input id="em-operacao-palavra" name="palavra_chave" type="password" autoComplete="off" required maxLength={256} />
        </label>
      </>}
      {error && <p className={styles.errorNotice} role="alert">{error}</p>}
      <button type="submit" className={styles.primaryButton} disabled={pending || valid === false}>
        {pending && <span className={styles.spinner} aria-hidden="true" />}{label}
      </button>
    </form>;
}
