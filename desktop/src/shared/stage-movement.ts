export type StageMovementAction = 'liberar' | 'retornar' | 'aprovar';
export type StageMovement = {
  kind: 'advance' | 'return' | 'final' | 'waiting' | 'decision' | 'invalid';
  stageId: string;
  number: string | null;
  equipment: string | null;
  origin: string;
  destinations: { id: string; name: string }[];
  pendingDestination: string | null;
  version: string;
};
export type StageMovementOptions = Partial<Record<StageMovementAction, StageMovement | null>>;
export const movementKind = {
  advance: 'Avanço de etapa', return: 'Retorno de etapa', final: 'Encerramento do roteiro',
  waiting: 'Liberação com aprovações pendentes', decision: 'Aprovação da etapa de retorno', invalid: 'Destino indisponível',
};
export function movementMessage(movement: Omit<StageMovement, 'version'>) {
  const project = movement.number || 'em recebimento';
  switch (movement.kind) {
    case 'advance': return `Você está liberando o projeto ${project} da célula ${movement.origin} para ${movement.destinations.map(cell => cell.name).join(', ')}.`;
    case 'return': return `Você está retornando o projeto ${project} da célula ${movement.origin} para ${movement.destinations.map(cell => cell.name).join(', ')}.`;
    case 'final': return 'Esta liberação corresponde à etapa final do roteiro.';
    case 'waiting': return `A célula ${movement.pendingDestination} ainda depende das demais aprovações do roteiro.`;
    case 'decision': return 'Esta decisão encerra a aprovação da etapa de retorno, sem encaminhamento a outra célula.';
    case 'invalid': return 'O roteiro do projeto não indica uma célula de destino válida para esta ação.';
  }
}

export function recordedMovement(movement: Omit<StageMovement, 'version'>) {
  const path = [movement.origin, ...movement.destinations.map(cell => cell.name)].join(' → ');
  return `${movementKind[movement.kind]} · ${path}`;
}
