import { movementKind, movementMessage, type StageMovement } from '../../shared/stage-movement';

export function StageMovementConfirmation({ movement, stage }: { movement: StageMovement; stage: string }) {
  return <div className="notice" aria-label="Conferir movimentação">
    <p><strong>Projeto</strong> {movement.number || 'Em recebimento'} · {movement.equipment || 'Equipamento sem descrição'}</p>
    <p><strong>Etapa</strong> {stage} · {movementKind[movement.kind]}</p>
    <p><strong>Origem</strong> {movement.origin}</p>
    {!!movement.destinations.length && <p><strong>Destino · {movement.destinations.map(cell => cell.name).join(', ')}</strong></p>}
    <p>{movementMessage(movement)}</p>
  </div>;
}
