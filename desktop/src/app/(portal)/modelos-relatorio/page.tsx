import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ReportDesigner } from '@/components/web/reports/report-designer';
import { CreateReportTemplate, ImportReportTemplate } from '@/components/web/reports/report-catalog-client';
import { CreateWordTemplate } from '@/components/web/reports/word-template-editor';
import { Empty, PageHeading, date } from '@/components/web/ui';
import { readReportLabSample, reportLabAccess, reportLabConfig, reportLabSamples } from '@/server/reports/lab';
import { readReportCatalogPage, reportCatalogAccess } from '@/server/reports/catalog';
import { reportCategories } from '@/server/reports/authoring';
import { reportPageFailure } from '@/server/reports/pages';

export default async function ReportModels({ searchParams }: { searchParams: Promise<{ modelo?: string; pagina?: string }> }) {
  const config = reportLabConfig();
  const query = await searchParams;
  if (!config) {
    const page = /^[1-9][0-9]{0,2}$/.test(query.pagina ?? '') ? Math.min(401, Number(query.pagina)) : 1;
    const session = await reportCatalogAccess().catch(reportPageFailure);
    const { models, workshopCode } = await readReportCatalogPage(session, (page - 1) * 50).catch(reportPageFailure);
    return <>
      <PageHeading title="Modelos de relatório" eyebrow={`OFICINA ${workshopCode}`}
        description="Cadastre modelos Word e PDF e atribua suas versões aos tipos de equipamento da oficina." />
      <section className="panel"><div className="panel-header"><h2>Novo modelo Word</h2></div>
        <div className="panel-content"><CreateWordTemplate /></div></section>
      <section className="panel"><div className="panel-header"><h2>Novo modelo PDF</h2></div><div className="panel-content"><CreateReportTemplate /></div></section>
      <section className="panel"><div className="panel-header"><h2>Importação de rascunho</h2></div><div className="panel-content"><ImportReportTemplate /></div></section>
      <section className="panel"><div className="panel-header"><h2>Modelos da oficina</h2></div>
        {models.length ? <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Modelo</th><th>Categoria</th><th>Publicação</th><th>Atualização</th></tr></thead>
          <tbody>{models.map(model => <tr key={model.id}>
            <td><Link className="table-title" href={`/modelos-relatorio/${model.id}`}>{model.title}</Link></td>
            <td>{reportCategories[model.category]}</td><td>{model.latest_version ? `Versão ${model.latest_version}` : 'Rascunho'}</td><td>{date(model.updated_at)}</td>
          </tr>)}</tbody>
        </table></div> : <Empty title="Nenhum modelo nesta página" detail="Crie um modelo ou volte à página anterior." />}
        {(page > 1 || (page < 401 && models.length === 50)) && <nav className="panel-content catalog-tabs" aria-label="Paginação dos modelos">
          {page > 1 && <Link href={`/modelos-relatorio?pagina=${page - 1}`}>Anterior</Link>}
          {page < 401 && models.length === 50 && <Link href={`/modelos-relatorio?pagina=${page + 1}`}>Próxima</Link>}
        </nav>}
      </section>
    </>;
  }
  const access = await reportLabAccess();
  if (!access.ok) {
    if (access.status === 401) redirect('/login');
    redirect(`/acesso?motivo=${access.status === 403 ? 'permissao' : 'indisponivel'}`);
  }

  const model = reportLabSamples.find(sample => sample.id === query.modelo) ?? reportLabSamples[0];
  const definition = await readReportLabSample(config.samples, model.id).catch(() => null);
  const draftKey = `em:report-lab:${access.session.profile.id}:${model.id}`;

  return <>
    <PageHeading eyebrow="ENGENHARIA E QUALIDADE" title="Modelos de relatório"
      description="Teste o layout e a geração de PDF com os dados de demonstração." />
    <nav className="catalog-tabs" aria-label="Modelos de demonstração">
      {reportLabSamples.map(sample => <Link key={sample.id} href={`/modelos-relatorio?modelo=${sample.id}`}
        aria-current={model.id === sample.id ? 'page' : undefined}>{sample.title}</Link>)}
    </nav>
    {definition ? <ReportDesigner key={draftKey} initial={definition} draftKey={draftKey} />
      : <section className="panel"><Empty title="Modelo indisponível" detail="O arquivo de demonstração não pôde ser aberto." /></section>}
  </>;
}
