'use client';

import { useState } from 'react';
import { displayProjectNumber, projectNumberSearch } from '@/shared/project-number';
import type { OperationFormCatalog as Catalog } from '@/server/operation/form-records';
import { projectLabel } from '@/server/operation/project-information';
import { operationFormHref } from './operation-form-links';
import s from './operation.module.css';

export function OperationFormCatalog({ data, href, peritagem }: { data: Catalog; href: string; peritagem: boolean }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase('pt-BR');
  const numberQuery = projectNumberSearch(search).toLocaleLowerCase('pt-BR');
  const matches = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ').toLocaleLowerCase('pt-BR').includes(query);
  const models = data.models.filter(item => matches(item.title, item.description));
  const titles = new Map(data.models.map(model => [model.id, model.title]));
  const records = data.records.filter(item => matches(item.title, item.code, titles.get(item.formId ?? ''))
    || displayProjectNumber(item.number).toLocaleLowerCase('pt-BR').includes(numberQuery));
  return <>
    {data.blocked && <div className={s.errorNotice} role="alert">{data.blockedReason}</div>}
    <nav aria-label="Tipo de formulário" className={s.row}>
      <a className={peritagem ? s.secondaryButton : s.primaryButton} href={href} aria-current={peritagem ? undefined : 'page'}>Todos os formulários</a>
      <a className={peritagem ? s.primaryButton : s.secondaryButton} href={`${href}?tipo=peritagem`} aria-current={peritagem ? 'page' : undefined}>Peritagem</a>
    </nav>
    <label className={s.field}>Buscar formulário ou registro
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={120} />
    </label>
    <section aria-labelledby="modelos-formulario">
      <h2 className={s.heading} id="modelos-formulario">Formulários vinculados</h2>
      {models.length ? <ul className={s.cards}>{models.map(model => <li key={model.id} className={s.card}>
        <h3>{model.title}</h3>
        {model.description && <p className={s.muted}>{model.description}</p>}
        <div className={s.row}>
          {(model.peritagem || model.type) && <span className={s.badge}>{model.peritagem ? 'Peritagem' : 'Inspeção'}</span>}
          {model.submittedRecordId && <span className={s.badge}>Respondido</span>}
          {!model.active && <span className={s.alertBadge}>Modelo inativo</span>}
        </div>
        {model.submittedRecordId
          ? <a className={s.primaryButton} href={operationFormHref(`${href}/registros/${model.submittedRecordId}`, peritagem)}>Visualizar respostas</a>
          : model.active && !data.blocked ? <a className={s.primaryButton} href={operationFormHref(`${href}/${model.id}`, peritagem)}>Abrir preenchimento</a>
          : <button className={s.primaryButton} disabled>Abrir preenchimento</button>}
      </li>)}</ul> : <p className={s.notice}>{data.models.length ? 'Nenhum formulário corresponde à busca.'
        : peritagem ? 'Nenhuma peritagem vinculada a esta célula no projeto.' : 'Nenhum formulário vinculado a esta célula no projeto.'}</p>}
    </section>
    <section aria-labelledby="registros-formulario">
      <h2 className={s.heading} id="registros-formulario">Registros enviados</h2>
      {records.length ? <ul className={s.cards}>{records.map(record => {
        const url = `${href}/registros/${record.id}`;
        const revision = record.status === 'direcionado';
        return <li key={record.id} className={s.card}>
          <span className={revision ? s.alertBadge : s.badge}>{projectLabel(record.status)}</span>
          <h3>{record.title || titles.get(record.formId ?? '') || 'Formulário'}{record.code ? ` · ${record.code}` : ''}</h3>
          {revision && record.reviewNote && <p className={s.muted}>{record.reviewNote}</p>}
          {revision && (data.blocked ? <button type="button" className={s.primaryButton} disabled>Corrigir revisão</button>
            : <a href={operationFormHref(url, peritagem, { modo: 'corrigir' })} className={s.primaryButton}>Corrigir revisão</a>)}
          <a href={operationFormHref(url, peritagem)} className={s.secondaryButton}>Visualizar respostas</a>
        </li>;
      })}</ul> : <p className={s.notice}>{data.records.length ? 'Nenhum registro corresponde à busca.' : 'Nenhum registro enviado para estes formulários.'}</p>}
    </section>
  </>;
}
