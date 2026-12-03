export const IDLE_MS = 600_000;
export const WARNING_MS = 60_000;
export const ACTIVITY_INTERVAL_MS = 5_000;

export function idlePhase(remainingMs: number): 'active' | 'warning' | 'expired' {
  if (remainingMs <= 0) return 'expired';
  return remainingMs <= WARNING_MS ? 'warning' : 'active';
}
