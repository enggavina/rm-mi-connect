import { displayProjectNumber } from '@/shared/project-number';
import { ContextBackLink } from '@/components/web/portal-navigation';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createWebData } from '@/server/web/data';
import { requireWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { readWorkshopOperations } from '@/server/web/workshop-operation-reader';
import { PageHeading, Status, Details, Empty, date } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
import { RecordReview } from '@/components/web/review';
import { mayReview, recordSections } from '@/components/web/review-model';
import { projectReportsEnabled } from '@/server/reports/project-report-data';

export default async function RegistroFormulario({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ resposta?: string | string[] }> }) {
  const { id } = await params;
  const session = await requireWebUser('em.forms.read');
  const data = await createWebData(session.client, session.sso?.capabilities, undefined, await readWorkshopOperations(session)).getRecord(id);
  if (!data) notFound();
  const { record, project, form, answers, questions, items, users } = data;
  const names = new Map(users.map(user => [user.id, user.nome]));
  const eligible = hasWebCapability(session, 'em.forms.review') && mayReview(record, session.profile);
  const sections = recordSections(answers, questions, items);
  const { resposta } = await searchParams;
  const focusAnswer = typeof resposta === 'string' && answers.some(answer => answer.id === resposta) ? resposta : undefined;
  const historicalCount = sections.flatMap(section => section.answers).filter(answer => answer.historical).length;
  const title = form?.titulo || form?.title || record.descricao || 'Registro de formulário';
  const projectLabel = displayProjectNumber(project?.numero || record.numero_projeto_rm);
  const reportsForRecord = project && ['aprovado', 'concluido'].includes(record.status) && !!session.sso && projectReportsEnabled()
    && hasWebCapability(session, 'em.projects.read') && hasWebCapability(session, 'em.documents.read');
  return <>
    <ContextBackLink href="/formularios"><Icon name="back" size={15} />Todos os formulários</ContextBackLink>
    <PageHeading eyebrow="CONSULTA E REVISÃO" title={title} description={`${record.codigo_text || (record.codigo != null ? `Registro ${record.codigo}` : 'Registro de formulário')}${projectLabel ? ` · ${projectLabel}` : ''}`} actions={project && <>
      {reportsForRecord && <Link className="button" href={`/projetos/${project.id}?tab=relatorios&registro=${record.id}`}>Relatórios deste registro</Link>}
      <Link className="button secondary" href={`/projetos/${project.id}?tab=formularios`}><Icon name="folder" size={15} />Ver projeto</Link>
    </>} />
    <section className="panel"><div className="panel-header"><h2>Dados do registro</h2><Status value={record.status} /></div><div className="panel-content"><Details values={[
      ['Projeto', projectLabel || project?.nome], ['Responsável pelo preenchimento', names.get(record.identidade_user_id) || names.get(record.responsavel_user_id) || names.get(record.created_by_user_id)],
      ['Avaliador', names.get(record.avaliador_user_id)], ['Concluído em', date(record.data_conclusao, true)], ['Revisado em', date(record.data_revisao, true)],
      ['Última atualização', date(record.updated_at, true)], ['Respostas registradas', answers.length], ['Parecer registrado', record.parecer],
    ]} /></div></section>
    {!!historicalCount && <div className="notice">{historicalCount} respostas históricas não têm uma questão atual vinculada. O conteúdo original permanece disponível para consulta.</div>}
    {!eligible && record.status === 'em_an_lise' && <div className="notice">A revisão está disponível ao avaliador designado ou a um administrador quando o formulário está preenchido.</div>}
    {record.status === 'direcionado' && <div className="notice">Este formulário está com a equipe para correção. O registro volta a ficar concluído após o envio das respostas corrigidas.</div>}
    {answers.length ? <RecordReview key={`${record.id}:${record.updated_at}:${focusAnswer ?? ''}`} recordId={record.id} version={record.updated_at} sections={sections} canReview={eligible} focusAnswer={focusAnswer} mediaOrigin={process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || ''} />
      : <section className="panel"><Empty title="Nenhuma resposta disponível" detail="Este registro permanece disponível para consulta. A revisão exige respostas enviadas pela equipe." icon="clipboard" /></section>}
  </>;
}
