import { z } from 'zod';
import { projectListStatuses } from './project-cache';
import { projectQrIdSchema } from '../web/project-qr-policy';

export const browserProjectFilters = z.object({
  page: z.string().regex(/^[1-9][0-9]{0,4}$/).transform(Number).pipe(z.number().max(10_000)).optional(),
  q: z.string().trim().max(120).optional(),
  status: z.enum(projectListStatuses).optional(),
  qr: z.enum(['invalido', 'indisponivel']).optional(),
}).strip();
export type BrowserProjectFilters = z.output<typeof browserProjectFilters>;
export const browserProjectCode = z.object({ cellId: z.uuid(), code: projectQrIdSchema });

export const operationCellCatalogPage = z.object({
  workshop_id: z.uuid(),
  table: z.literal('rm_celulas'),
  complete: z.boolean(),
  rows: z.array(z.object({
    id: z.uuid(), nome: z.string(), codigo: z.string().nullish(),
    indice: z.number().nullish(), ordem: z.number().nullish(),
    updated_at: z.iso.datetime({ offset: true }),
  })).max(250),
}).strict();
export type OperationCell = z.infer<typeof operationCellCatalogPage>['rows'][number];
