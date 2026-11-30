'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './operation.module.css';

const codePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function OperationProjectQr({ endpoint, onRead }: { endpoint: string; onRead?: never } | { endpoint?: never; onRead(code: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [scanning, setScanning] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [manual, setManual] = useState(false);

  useEffect(() => {
    if (!scanning || !video.current) return;
    const preview = video.current;
    let active = true;
    let stream: MediaStream | undefined;
    let frame: number;

    function release() {
      active = false;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      if (preview.srcObject === stream) preview.srcObject = null;
    }
    function closeWhenHidden() {
      if (document.visibilityState === 'hidden') {
        release();
        dialog.current?.close();
      }
    }
    async function read() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Câmera indisponível');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 } }, audio: false });
        if (!active) { release(); return; }
        preview.srcObject = stream;
        await preview.play();
        const { default: decode } = await import('jsqr');
        if (!active) return;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Leitor indisponível');
        setReady(true);
        let last = -200;
        function next(now: number) {
          if (!active) return;
          if (context && preview.videoWidth > 0 && preview.videoHeight > 0 && now - last >= 180) {
            last = now;
            canvas.width = Math.min(640, preview.videoWidth);
            canvas.height = Math.max(1, Math.round(canvas.width * preview.videoHeight / preview.videoWidth));
            context.drawImage(preview, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
            if (decoded?.data) {
              release();
              dialog.current?.close();
              if (codePattern.test(decoded.data)) {
                if (onRead) onRead(decoded.data.toLowerCase());
                else window.location.assign(`${endpoint}?codigo=${encodeURIComponent(decoded.data.toLowerCase())}`);
              } else {
                setError('Use o QR Code de uma etiqueta EM ou digite o código do projeto.');
              }
              return;
            }
          }
          frame = requestAnimationFrame(next);
        }
        frame = requestAnimationFrame(next);
      } catch {
        if (!active) return;
        release();
        dialog.current?.close();
        setError('Câmera indisponível. Permita o acesso à câmera ou digite o código do projeto.');
      }
    }
    document.addEventListener('visibilitychange', closeWhenHidden);
    window.addEventListener('pagehide', release);
    void read();
    return () => {
      release();
      document.removeEventListener('visibilitychange', closeWhenHidden);
      window.removeEventListener('pagehide', release);
    };
  }, [endpoint, onRead, scanning]);

  return <section className={styles.card}>
    {!onRead && <><h2>Abrir pelo QR Code</h2>
      <p className={styles.muted}>Leia a etiqueta EM para abrir um projeto desta célula.</p></>}
    <button type="button" className={styles.secondaryButton} onClick={() => {
      setError('');
      setReady(false);
      dialog.current?.showModal();
      setScanning(true);
    }}>Ler QR Code</button>
    {!onRead && <button type="button" className={styles.secondaryButton} aria-expanded={manual}
      onClick={() => setManual(!manual)}>{manual ? 'Cancelar digitação do código' : 'Digitar código do projeto'}</button>}
    {!onRead && manual && <form action={endpoint} className={styles.loginForm}>
      <label className={styles.field}>Código do projeto (UUID)
        <input name="codigo" autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={36} required placeholder="Cole o código exibido na etiqueta EM" />
      </label>
      <button className={styles.primaryButton} type="submit">Abrir pelo código</button>
    </form>}
    {error && <p className={styles.errorNotice} role="alert">{error}</p>}
    <dialog ref={dialog} className={styles.scanner} aria-labelledby="operation-scanner-title" onClose={() => setScanning(false)}>
      <div className={styles.scannerContent}>
        <h3 id="operation-scanner-title">Aponte a câmera para o QR Code da etiqueta EM.</h3>
        {!ready && <p role="status">Aguardando a câmera…</p>}
        <video ref={video} playsInline autoPlay muted aria-label="Visualização da câmera" />
        <button className={styles.primaryButton} type="button" onClick={() => dialog.current?.close()}>Cancelar leitura</button>
      </div>
    </dialog>
  </section>;
}
