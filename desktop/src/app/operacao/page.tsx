import { loadBrowserOperationCells } from '@/server/operation/session';
import { OperationCellCatalog } from './operation-view';

export default async function OperationCellsPage() {
  return <OperationCellCatalog result={await loadBrowserOperationCells()} />;
}
