'use server';

import { z } from 'zod';
import { projectViewCommandSchema } from '../../shared/project-list-view';
import { hasWebCapability } from './auth-policy';
import { getWebUser } from './auth';
import { ssoWorkshopRead } from './sso-bridge';

export async function changeSavedProjectView(input: unknown) {
  const command = projectViewCommandSchema.safeParse(input);
  if (!command.success) return { ok: false as const, error: 'Confira o nome e as condições do filtro.' };
  try {
    const access = await getWebUser('em.projects.read');
    if (!access?.sso) return { ok: false as const, error: 'Entre com sua conta corporativa para salvar filtros.' };
    const planning = hasWebCapability(access, 'em.planning.read');
    if ('view' in command.data && !planning && command.data.view.conditions.some(rule => rule.field === 'cell')) {
      return { ok: false as const, error: 'Seu acesso atual não inclui o filtro por célula.' };
    }
    const result = await ssoWorkshopRead(access.sso, access.client)('project_list', { preference: command.data, planning });
    const parsed = z.union([z.object({ id: z.uuid() }).strict(), z.object({ error: z.enum(['conflict', 'duplicate_name', 'limit']) }).strict()]).parse(result);
    if ('id' in parsed) return { ok: true as const, id: parsed.id };
    return { ok: false as const, error: {
      conflict: 'O filtro foi atualizado em outra sessão. Recarregue a lista de filtros.',
      duplicate_name: 'Já existe um filtro com esse nome nesta oficina.',
      limit: 'Você pode manter até 30 filtros nesta oficina.',
    }[parsed.error] };
  } catch {
    return { ok: false as const, error: 'Não foi possível salvar a alteração nos filtros. Confira sua conexão e seu acesso.' };
  }
}
