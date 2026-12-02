import { display } from '../ui';

export type WordOccurrence = {
  id: string; cell_id: string; form_id: string;
  status: string | null; submitted_at: string | null;
};
export type WordFormSource = {
  celula: string; formulario: string; nome_celula: string | null;
  nome_formulario: string | null; ocorrencia: string | null;
};
export type WordFieldCount = { obrigatorios: number; validados: number; percentual: number | null };
export type WordFormCount = WordFieldCount & Pick<WordFormSource, 'celula' | 'formulario'>;

export const wordFormKey = (cell: string, form: string) => `${cell}/${form}`;
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function WordFormOccurrences({ sources, occurrences, chosen, disabled, onChange, counts = [] }: {
  sources: WordFormSource[]; occurrences: WordOccurrence[]; chosen: Record<string, string>;
  disabled: boolean; onChange: (key: string, id: string) => void; counts?: WordFormCount[];
}) {
  if (!sources.length) return null;
  return <details>
    <summary>Envios de formulário utilizados</summary>
    {sources.map(source => {
      const key = wordFormKey(source.celula, source.formulario);
      const options = occurrences.filter(item => item.cell_id === source.celula && item.form_id === source.formulario);
      const count = counts.find(item => item.celula === source.celula && item.formulario === source.formulario);
      return <div className="field" key={key}>
        <label>
          <span>{[source.nome_celula, source.nome_formulario].filter(Boolean).join(' · ') || 'Formulário'}</span>
          <select value={chosen[key] ?? ''} disabled={disabled || !options.length} onChange={event => onChange(key, event.target.value)}>
            <option value="">{source.ocorrencia ? 'Seleção automática do EM' : 'Sem envio preenchido'}</option>
            {options.map(item => <option value={item.id} key={item.id}>{item.submitted_at ? date.format(new Date(item.submitted_at)) : item.id.slice(0, 8)}
              {item.status ? ` · ${display(item.status)}` : ''}</option>)}
          </select>
        </label>
        {count && <p>{count.validados} de {count.obrigatorios} campos validados</p>}
        {source.ocorrencia && options.some(item => item.id === source.ocorrencia) &&
          <a className="text-link" href={`/formularios/${source.ocorrencia}`}>Abrir envio utilizado</a>}
      </div>;
    })}
  </details>;
}
