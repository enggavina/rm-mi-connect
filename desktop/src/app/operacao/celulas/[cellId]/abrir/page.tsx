import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { browserProjectCode } from '@/server/operation/browser-catalog';
import { loadBrowserOperationProjects } from '@/server/operation/session';
import { operationIssue } from '../../../operation-screen';

export default async function OpenOperationProject({ params, searchParams }: {
  params: Promise<{ cellId: string }>;
  searchParams: Promise<{ codigo?: string | string[] }>;
}) {
  const [{ cellId }, { codigo }] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(cellId).success) notFound();
  const cellPath = `/operacao/celulas/${cellId}`;
  const selection = browserProjectCode.safeParse({ cellId, code: codigo });
  if (!selection.success) redirect(`${cellPath}?qr=invalido`);
  const result = await loadBrowserOperationProjects({ mode: 'list', cellId, projectId: selection.data.code });
  if (result.status === 'missing') redirect(`${cellPath}?qr=indisponivel`);
  if (result.status !== 'ok') return operationIssue(result.status);
  redirect(`${cellPath}/projetos/${result.data.items[0].project_id}`);
}
