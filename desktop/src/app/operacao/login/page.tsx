import Image from 'next/image';
import { OperationHeading, OperationScreen } from '../operation-screen';
import styles from '../operation.module.css';
import { OperationLoginForm } from './operation-login-form';

const errors = {
  invalid: 'Confira o e-mail e a senha do dispositivo.',
  forbidden: 'Consulte o responsável pelos acessos para revisar os vínculos da oficina.',
  session: 'O prazo para identificar o operador expirou. Entre novamente com a conta do dispositivo.',
  unavailable: 'O acesso à operação está indisponível. Tente novamente em alguns instantes.',
} as const;

export default async function OperationLoginPage({ searchParams }: { searchParams: Promise<{ erro?: string | string[] }> }) {
  const { erro } = await searchParams;
  const error = typeof erro === 'string' && Object.hasOwn(errors, erro) ? errors[erro as keyof typeof errors] : undefined;
  return <OperationScreen auth>
    <OperationHeading eyebrow="Operação da oficina" title="Acesso ao EM" description="Entre com a conta autorizada para este dispositivo." />
    <section className={styles.card}>
      <Image className={styles.accessLogo} src="/mi-electric-brasil.svg" alt="MI Electric Brasil" width={138} height={136} priority />
      <OperationLoginForm step="device" error={error} />
    </section>
    <p className={styles.muted}>Após entrar, identifique o operador para escolher uma das células permitidas em seu cadastro.</p>
  </OperationScreen>;
}
