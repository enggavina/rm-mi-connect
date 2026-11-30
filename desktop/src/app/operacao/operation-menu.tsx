'use client';

import { useRef } from 'react';
import { Icon } from '@/components/web/icons';
import styles from './operation.module.css';

export function SwitchOperator() {
  return <form action="/operacao/trocar-operador" method="post" className={styles.buttonForm}>
    <button className={styles.secondaryButton} type="submit">Trocar operador</button>
  </form>;
}

export function OperationMenu({ operatorName, workshop }: { operatorName: string; workshop?: string }) {
  const menu = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} className={styles.iconButton} type="button" aria-label="Abrir menu do operador"
      aria-haspopup="dialog" onClick={() => menu.current?.showModal()}><Icon name="menu" size={23} /></button>
    <dialog ref={menu} className={styles.menu} aria-labelledby="operation-menu-heading"
      onClose={() => trigger.current?.focus()}>
      <div className={styles.menuContent}>
        <div className={styles.menuHeading}>
          <h2 id="operation-menu-heading">Menu do operador</h2>
          <button className={styles.iconButton} type="button" aria-label="Fechar menu"
            onClick={() => menu.current?.close()}><Icon name="close" size={23} /></button>
        </div>
        <section className={styles.card}>
          <h3>{operatorName}</h3>
          {workshop && <p className={styles.muted}>{workshop}</p>}
          <a href="/operacao" className={styles.primaryButton}>Minhas células</a>
          <a href="/operacao/recebimento" className={styles.secondaryButton}>Recebimento de equipamento</a>
          <SwitchOperator />
        </section>
        <form action="/operacao/sair" method="post" className={styles.buttonForm}>
          <button className={styles.secondaryButton} type="submit">Sair da conta do dispositivo</button>
        </form>
      </div>
    </dialog>
  </>;
}
