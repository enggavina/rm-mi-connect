import { displayProjectNumber } from '@/shared/project-number';
import type { CapacitySnapshot } from '@/server/web/capacity-data';
import type { GanttItem } from '@/server/web/gantt-data';
import { isoCalendarDay, planningDay } from '@/server/web/gantt';
import { dailyLoad } from './capacity-model';

const applicable = (row: GanttItem) => row.status !== 'n_a';
const maxEnd = (rows: GanttItem[]) => {
  const active = rows.filter(applicable);
  const ends = active.map(row => planningDay(row.data_limite));
  return ends.length && ends.every((end): end is number => end !== null) ? Math.max(...ends) : null;
};
export function comparePcpScenario(original: GanttItem[], proposed: GanttItem[], capacity: CapacitySnapshot | null) {
  const beforeEnd = maxEnd(original), proposedEnd = maxEnd(proposed);
  const originals = new Map(original.map(row => [row.id, row]));
  const changes = new Map(proposed.filter(row => {
    const before = originals.get(row.id);
    return before && (before.data_inicio !== row.data_inicio || before.data_limite !== row.data_limite);
  }).map(row => [row.id, row]));
  if (!capacity?.complete) return { beforeEnd, proposedEnd, affected: [], moves: [], missing: [...changes.keys()], outside: [], complete: false };

  const windowStart = planningDay(capacity.start)!;
  const windowEnd = windowStart + capacity.days - 1;
  const loadedAllocations = new Set(capacity.bookings.map(row => row.allocation_id));
  const missing: string[] = [];
  const outside = new Set<string>();
  for (const [id, row] of changes) {
    const before = originals.get(id)!;
    if (!loadedAllocations.has(id)) missing.push(id);
    if ([before.data_inicio, before.data_limite, row.data_inicio, row.data_limite].some(value => {
      const day = planningDay(value);
      return day === null || day < windowStart || day > windowEnd;
    })) outside.add(id);
  }
  const moves: { id: string; allocation: string; on: string; to: string; resource: string }[] = [];
  const resourceById = new Map(capacity.resources.map(resource => [resource.id, resource]));
  const revised = capacity.bookings.flatMap(booking => {
    const row = changes.get(booking.allocation_id), before = originals.get(booking.allocation_id);
    if (!row || !before) return [booking];
    const from = planningDay(before.data_inicio), to = planningDay(row.data_inicio);
    const end = planningDay(row.data_limite), day = planningDay(booking.day);
    if (from === null || to === null || end === null || day === null) return [booking];
    const shifted = day + to - from;
    if (shifted < windowStart || shifted > windowEnd) { outside.add(booking.allocation_id); return [booking]; }
    if (shifted > end) { outside.add(booking.allocation_id); return [booking]; }
    if (shifted === day) return [booking];
    const destination = isoCalendarDay(shifted);
    moves.push({ id: booking.id, allocation: booking.allocation_id, on: booking.day, to: destination,
      resource: resourceById.get(booking.resource_id)?.name ?? 'Recurso' });
    return [{ ...booking, day: destination }];
  });
  const before = dailyLoad(capacity.resources, capacity.bookings, capacity.start, capacity.days);
  const after = dailyLoad(capacity.resources, revised, capacity.start, capacity.days);
  const own = new Set(original.map(row => row.projeto_id));
  const affected = after.rows.flatMap((row, index) => row.days.flatMap((day, offset) => {
    const old = before.rows[index].days[offset];
    if (old.bookedMinutes === day.bookedMinutes) return [];
    return [{ resource: row.resource.name, day: day.date, before: old.bookedMinutes, after: day.bookedMinutes,
      available: day.availableMinutes, conflict: day.overloaded,
      otherOrders: [...new Set(day.bookings.filter(item => !own.has(item.project_id)).map(item => displayProjectNumber(item.numero_projeto) || 'Projeto sem OS'))] }];
  }));
  return { beforeEnd, proposedEnd, affected, moves, missing, outside: [...outside], complete: true };
}
