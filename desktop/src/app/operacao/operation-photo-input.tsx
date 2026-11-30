'use client';

import { useEffect, useRef, useState } from 'react';
import { MAX_OPERATION_PHOTO_BYTES } from '@/shared/operation-photo';
import styles from './operation.module.css';

async function encodePhoto(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) throw new Error('Imagem sem dimensões.');
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 1800 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Imagem indisponível.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob || blob.type !== 'image/jpeg' || blob.size > MAX_OPERATION_PHOTO_BYTES) throw new Error('Imagem inválida.');
  return new File([blob], 'evidencia.jpg', { type: 'image/jpeg' });
}

type Props = { file: File | null; disabled: boolean; onChange(file: File | null): void; onPreparing(preparing: boolean): void };

export function OperationPhotoInput({ file, disabled, onChange, onPreparing }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const cameraPicker = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const [ready, setReady] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!camera || !video.current) return;
    const element = video.current;
    let active = true;
    let stream: MediaStream | undefined;
    function stop() {
      active = false;
      stream?.getTracks().forEach(track => track.stop());
      element.srcObject = null;
    }
    function hide() {
      if (document.visibilityState !== 'hidden') return;
      stop();
      dialog.current?.close();
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false,
        });
        if (!active) { stop(); return; }
        element.srcObject = stream;
        await element.play();
        if (active) setReady(true);
      } catch {
        if (!active) return;
        stop();
        dialog.current?.close();
        setError('Câmera indisponível. Permita o acesso ou selecione uma imagem.');
      }
    }
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', stop);
    void start();
    return () => {
      stop();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', stop);
    };
  }, [camera]);

  async function prepare(read: () => Promise<File>, failure: string) {
    setError('');
    setPreparing(true);
    onPreparing(true);
    try { onChange(await read()); }
    catch { setError(failure); }
    finally { setPreparing(false); onPreparing(false); }
  }

  function select(selected: File | undefined) {
    if (!selected) return;
    void prepare(async () => {
      const url = URL.createObjectURL(selected);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return await encodePhoto(image, image.naturalWidth, image.naturalHeight);
      } finally { URL.revokeObjectURL(url); }
    }, 'Não foi possível ler a imagem. Selecione uma foto JPEG ou PNG.');
  }

  function takePhoto() {
    const element = video.current;
    if (!element || !ready || preparing) return;
    void prepare(async () => {
      const image = encodePhoto(element, element.videoWidth, element.videoHeight);
      dialog.current?.close();
      return await image;
    }, 'Não foi possível capturar a foto. Tente novamente.');
  }

  return <div className={styles.photoInput}>
    {preview && <img className={styles.capturePreview} src={preview} alt="Prévia da foto selecionada" />}
    <div className={styles.photoInputButtons}>
      <button className={styles.secondaryButton} type="button" disabled={disabled || preparing} onClick={() => {
        setError('');
        if (!navigator.mediaDevices?.getUserMedia) { cameraPicker.current?.click(); return; }
        setReady(false);
        dialog.current?.showModal();
        setCamera(true);
      }}>Tirar foto</button>
      <button className={styles.secondaryButton} type="button" disabled={disabled || preparing}
        onClick={() => picker.current?.click()}>Selecionar imagem</button>
      {file && <button className={styles.secondaryButton} type="button" disabled={disabled || preparing}
        onClick={() => { onChange(null); setError(''); }}>Remover foto</button>}
    </div>
    <input hidden ref={picker} aria-label="Arquivo da foto" type="file" accept="image/*" disabled={disabled || preparing}
      onChange={event => { select(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
    <input hidden ref={cameraPicker} aria-label="Captura pelo dispositivo" type="file" accept="image/*" capture="environment"
      disabled={disabled || preparing} onChange={event => { select(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
    {preparing && <p className={styles.notice} role="status">Preparando a foto…</p>}
    {error && <p className={styles.errorNotice} role="alert">{error}</p>}
    <dialog ref={dialog} className={styles.scanner} aria-label="Tirar foto" onClose={() => setCamera(false)}>
      <div className={styles.scannerContent}>
        {!ready && <p role="status">Aguardando a câmera…</p>}
        <video ref={video} muted autoPlay playsInline aria-label="Visualização da câmera" />
        <button className={styles.primaryButton} type="button" onClick={takePhoto} disabled={!ready}>Capturar</button>
        <button className={styles.secondaryButton} type="button" onClick={() => dialog.current?.close()}>Cancelar</button>
      </div>
    </dialog>
  </div>;
}
