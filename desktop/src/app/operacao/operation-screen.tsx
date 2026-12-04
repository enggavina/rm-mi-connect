import { displayProjectNumber } from '@/shared/project-number';
import Image from 'next/image';
import { notFound, redirect } from 'next/navigation';
import { AccessLayout } from '@/components/web/access';
import { Icon } from '@/components/web/icons';
import { OperationMenu, SwitchOperator } from './operation-menu';
import { OperationHistory } from './operation-history';
import styles from './operation.module.css';

export type OperationRoute = '/operacao' | '/operacao/validacao';

export function OperationScreen({ workshop, operatorName, base = '/operacao', auth = false, children }: {
  workshop?: { name: string; code: string };
  operatorName?: string;
  base?: OperationRoute;
  auth?: boolean;
  children: React.ReactNode;
}) {
  const validation = base === '/operacao/validacao';
  return <div className={styles.shell}>
    {!auth && <OperationHistory />}
    <a className="skip-link" href="#operacao-conteudo">Ir para o conteúdo</a>
    <header className={styles.header}>
      <OperationBrand />
      {validation ? <a className={styles.secondaryButton} href="/painel">Voltar ao portal</a>
        : !auth && operatorName && <OperationMenu workshop={workshop?.name} operatorName={operatorName} />}
    </header>
    <main id="operacao-conteudo" className={auth ? styles.authContent : styles.content}>{children}</main>
  </div>;
}

export function OperationBrand() {
  return <div className={styles.brand} aria-label="EM, MI Electric Brasil">
    <Image src="/workshop/brand/mi-symbol.svg" alt="" width={46} height={46} />
    <div><strong>EM</strong><span>MI Electric Brasil</span></div>
  </div>;
}

export function OperationHeading({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) {
  return <div className={styles.screenHeading}>
    {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
    <h1>{title}</h1>
    {description && <p className={styles.muted}>{description}</p>}
  </div>;
}

export function OperationNotice({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <div className={error ? styles.errorNotice : styles.notice} role={error ? 'alert' : 'status'}>{children}</div>;
}

export function OperationBack({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} className={styles.back}><Icon name="back" size={20} />{children}</a>;
}

export function projectTitle(project: { numero: string | null; nome: string | null }) {
  return displayProjectNumber(project.numero) || project.nome || 'Projeto em recebimento';
}

export function operationIssue(status: 'session' | 'forbidden' | 'unavailable' | 'missing', base: OperationRoute = '/operacao') {
  const validation = base === '/operacao/validacao';
  if (status === 'session') {
    if (!validation) redirect('/operacao/login');
    return <AccessLayout title="Validação do EM Operacional" description="Entre no portal com a sua conta Microsoft corporativa. No painel, abra Validar EM Operacional.">
      <a href="/login" className="button">Acessar o portal</a>
    </AccessLayout>;
  }
  if (status === 'missing') notFound();
  const forbidden = status === 'forbidden';
  const detail = validation ? 'Consulte o responsável pelos acessos para verificar sua autorização de validação.'
    : 'Consulte o responsável pelos acessos para verificar o vínculo do dispositivo e do operador.';
  return <OperationScreen base={base}>
    <OperationHeading title={forbidden ? 'Acesso à oficina indisponível' : 'Consulta indisponível'} />
    <OperationNotice error>{forbidden ? detail : 'A operação está temporariamente indisponível.'}</OperationNotice>
    {forbidden && !validation && <SwitchOperator />}
    <a href={forbidden ? validation ? '/painel' : '/operacao/login' : base} className={styles.secondaryButton}>
      {forbidden ? validation ? 'Voltar ao portal' : 'Voltar ao acesso' : 'Consultar células'}
    </a>
  </OperationScreen>;
}

export function OperationNotFoundScreen({ base = '/operacao' }: { base?: OperationRoute }) {
  return <OperationScreen base={base}>
    <OperationHeading title="Consulta indisponível" />
    <OperationNotice error>Volte às células para consultar os projetos permitidos.</OperationNotice>
    <a href={base} className={styles.secondaryButton}>Voltar às células</a>
  </OperationScreen>;
}
