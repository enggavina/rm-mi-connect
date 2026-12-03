import { ContextBackLink } from '@/components/web/portal-navigation';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeading } from '@/components/web/ui';
import { ReportTemplateEditor } from '@/components/web/reports/report-template-editor';
import { WordTemplateEditor } from '@/components/web/reports/word-template-editor';
import { CreateReportTemplate } from '@/components/web/reports/report-catalog-client';
import { reportCategories } from '@/server/reports/authoring';
import { readReportTemplateEditor, reportCatalogAccess } from '@/server/reports/catalog';
import { reportPageFailure } from '@/server/reports/pages';

export default async function ReportTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const session = await reportCatalogAccess().catch(reportPageFailure);
  const { model, sources, workshopCode } = await readReportTemplateEditor(session, id).catch(reportPageFailure);

  return <>
    <ContextBackLink href="/modelos-relatorio">Modelos de relatório</ContextBackLink>
    <PageHeading title={model.title} eyebrow={`OFICINA ${workshopCode}`} description={reportCategories[model.category]} />
    <WordTemplateEditor key={`word:${model.id}`} model={model} sources={sources} />
    <ReportTemplateEditor key={`${model.id}:${model.revision}`} model={model} sources={sources} />
    <section className="panel" aria-label="Duplicar o modelo"><div className="panel-header"><h2>Duplicar modelo</h2></div>
      <div className="panel-content"><CreateReportTemplate source={{ id: model.id, title: model.title }} /></div>
    </section>
  </>;
}
