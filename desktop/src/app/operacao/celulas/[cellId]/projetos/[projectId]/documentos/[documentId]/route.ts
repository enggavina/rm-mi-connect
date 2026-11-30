import { projectActivityPath } from '@/server/operation/project-activity';
import { documentKey } from '@/server/operation/project-library';
import { loadBrowserProjectDocument } from '@/server/operation/session';
import { operationAssetResponse } from '@/server/operation/http';

const selection = projectActivityPath.extend({ documentId: documentKey });

export async function GET(_request: Request, { params }: { params: Promise<{ cellId: string; projectId: string; documentId: string }> }) {
  const path = selection.safeParse(await params);
  if (!path.success) return operationAssetResponse({ status: 'missing' });
  const { documentId, ...project } = path.data;
  return operationAssetResponse(await loadBrowserProjectDocument(project, documentId.toLowerCase()));
}
