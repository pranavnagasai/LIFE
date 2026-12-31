/** The to-do list: one-off tasks and repeating ones (habits), seen day by day. No React, no database. */
import type { PlannerItem, Routine, RoutineLog } from '../data/db'
import { addDays, fromMin, iso, parseIso, toMin, weekday } from './dates'
import { periodOf, type Cadence } from './streaks'

export type Task = {
  key: string; id: string; title: string; day: string | null; time: string | null; duration: number | null
  done: boolean; group: string | null; important: boolean; saved: boolean; repeat: Cadence | null; created: string
  item?: PlannerItem; routine?: Routine
}

/** A repeating task with no start date of its own began the day it was made. */
export const startOf = (r: Routine) => r.start_date ?? (r.created_at ? iso(new Date(r.created_at)) : '2000-01-01')

/** Weekly falls on the start's weekday; monthly on its day, or the month's last day when that is missing. */
export function occursOn(start: string, cadence: Cadence, day: string): boolean {
  if (day < start) return false
  if (cadence === 'daily') return true
  if (cadence === 'weekly') return weekday(start) === weekday(day)
  const d = parseIso(day), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return d.getDate() === Math.min(parseIso(start).getDate(), last)
}
export function nextDates(start: string, cadence: Cadence, n: number): string[] {
  const out: string[] = []
  for (let day = start, i = 0; i < 400 && out.length < n; i++, day = addDays(day, 1))
    if (occursOn(start, cadence, day)) out.push(day)
  return out
}

/** A group that was deleted leaves its tasks in Main. */
const groupOf = (id: string | null | undefined, groups: ReadonlySet<string>) => (id && groups.has(id) ? id : null)

export const fromItem = (i: PlannerItem, groups: ReadonlySet<string>): Task => ({
  key: i.id, id: i.id, title: i.title, day: i.scheduled_date ?? null, time: i.scheduled_time ?? null,
  duration: i.duration_min ?? null, done: i.is_done, group: groupOf(i.group_id, groups), important: !!i.important,
  saved: !!i.saved, repeat: null, created: i.created_at ?? '', item: i,
})
export const fromRoutine = (r: Routine, day: string, done: readonly string[], groups: ReadonlySet<string>): Task => ({
  key: `${r.id}:${day}`, id: r.id, title: r.title, day, time: r.time_of_day ?? null, duration: r.duration_min ?? null,
  done: done.some(d => periodOf(r.cadence, d) === periodOf(r.cadence, day)), group: groupOf(r.group_id, groups),
  important: !!r.important, saved: false, repeat: r.cadence, created: r.created_at ?? '', routine: r,
})

/** The days each repeating task was ticked. */
export function ticks(logs: readonly RoutineLog[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const l of logs) if (l.done && !l.deleted_at) out.set(l.routine_id, [...(out.get(l.routine_id) ?? []), l.log_date])
  return out
}

type Data = { items: readonly PlannerItem[]; routines: readonly Routine[]; logs: readonly RoutineLog[]; groups: ReadonlySet<string> }
const live = <T extends { deleted_at?: string | null }>(x: readonly T[]) => x.filter(r => !r.deleted_at)

/** Today's list: due today, left over from earlier, undated, and whatever was finished today. */
export function todayTasks({ items, routines, logs, groups }: Data, today: string): Task[] {
  const done = ticks(logs)
  const once = live(items).filter(i => i.is_done
    ? i.scheduled_date === today || (!!i.done_at && iso(new Date(i.done_at)) === today)
    : !i.scheduled_date || i.scheduled_date <= today)
  const again = live(routines).filter(r => occursOn(startOf(r), r.cadence, today))
  return [...once.map(i => fromItem(i, groups)), ...again.map(r => fromRoutine(r, today, done.get(r.id) ?? [], groups))]
}

/** Everything on those days, with repeats filled into each day they fall on. */
export function dayTasks({ items, routines, logs, groups }: Data, days: readonly string[]): Task[] {
  const done = ticks(logs), shown = new Set(days)
  const once = live(items).filter(i => i.scheduled_date && shown.has(i.scheduled_date)).map(i => fromItem(i, groups))
  const again = live(routines).flatMap(r => days.filter(d => occursOn(startOf(r), r.cadence, d)).map(d => fromRoutine(r, d, done.get(r.id) ?? [], groups)))
  return [...once, ...again].sort(byTime)
}
/** The calendar draws Main. Groups, and what does not fit, are counted as "+N more". */
export const onCalendar = (t: Task) => !t.group

const byTime = (a: Task, b: Task) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.created.localeCompare(b.created) || a.title.localeCompare(b.title)
/** Finished tasks sink to the bottom. `held` ones stay put for a moment, so the tick can be seen. */
export const sortTasks = (tasks: readonly Task[], held: ReadonlySet<string> = new Set()) =>
  [...tasks].sort((a, b) => Number(a.done && !held.has(a.key)) - Number(b.done && !held.has(b.key)) || byTime(a, b))

/** What the calendar draws, best first, since a day has little room: open before finished, then starred, then one-offs before repeats. */
export const calendarTasks = (tasks: readonly Task[], held: ReadonlySet<string> = new Set()) => {
  const sunk = (t: Task) => Number(t.done && !held.has(t.key))
  return tasks.filter(onCalendar).sort((a, b) => sunk(a) - sunk(b) || Number(b.important) - Number(a.important) || Number(!!a.repeat) - Number(!!b.repeat) || byTime(a, b))
}

export const endTime = (from: string, minutes: number | null) => fromMin(Math.min(1439, toMin(from) + (minutes ?? 60)))
/** An end at or before the start means the usual hour. */
export const minutesBetween = (from: string, to: string | null) => (to && toMin(to) > toMin(from) ? toMin(to) - toMin(from) : 60)
