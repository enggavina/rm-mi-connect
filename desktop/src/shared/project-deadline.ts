export const PROJECT_TIME_ZONE = 'America/Sao_Paulo';

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: PROJECT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const civilDate = /^\d{4}-\d{2}-\d{2}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function projectCalendarDay(value: unknown): string | null {
  if (typeof value === 'string') {
    if (!civilDate.test(value) && !timestamp.test(value)) return null;
    const day = value.slice(0, 10);
    const utc = new Date(`${day}T00:00:00Z`);
    if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return null;
    if (value === day) return day;
    value = new Date(value);
  }
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
  const parts = Object.fromEntries(dayFormat.formatToParts(value).map(part => [part.type, part.value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
}

export function projectBusinessDayStart(now = new Date()): string {
  const day = projectCalendarDay(now);
  const offset = new Intl.DateTimeFormat('en-US', {
    timeZone: PROJECT_TIME_ZONE, timeZoneName: 'longOffset',
  }).formatToParts(now).find(part => part.type === 'timeZoneName')?.value;
  return `${day}T00:00:00${offset && offset !== 'GMT' ? offset.slice(3) : 'Z'}`;
}

export function projectDeadline(project: Record<string, unknown>, now = new Date()) {
  const day = projectCalendarDay(project.data_prevista_final);
  const today = projectCalendarDay(now);
  const closed = !!project.data_real_de_entrega ||
    ['cancelado', 'finalizando_para_faturar'].includes(String(project.status_pcp));
  return {
    text: day ? day.split('-').reverse().join('/') : '—',
    overdue: !!day && !!today && day < today && !closed,
  };
}
