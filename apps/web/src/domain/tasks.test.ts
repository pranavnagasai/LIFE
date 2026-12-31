import { describe, expect, it } from 'vitest'
import type { PlannerItem, Routine, RoutineLog } from '../data/db'
import { calendarTasks, dayTasks, endTime, minutesBetween, nextDates, occursOn, onCalendar, sortTasks, todayTasks } from './tasks'
import { arrange, columnsIn, heightFor, rowsFit, settle } from './tiles'

const item = (id: string, p: Partial<PlannerItem> = {}): PlannerItem => ({ id, title: id, is_done: false, ...p })
const routine = (id: string, p: Partial<Routine> = {}): Routine => ({ id, title: id, cadence: 'daily', start_date: '2026-12-01', ...p })
const none = new Set<string>()
const day = '2026-12-30' // a Wednesday

describe('repeating tasks', () => {
  it('fall on the right days', () => {
    expect(occursOn('2026-12-30', 'weekly', '2027-01-06')).toBe(true)
    expect(occursOn('2026-12-30', 'weekly', '2027-01-07')).toBe(false)
    expect(occursOn('2026-12-30', 'daily', '2026-12-29')).toBe(false)
    expect(nextDates('2026-12-31', 'monthly', 3)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28'])
  })
  it('are done for the whole period they were ticked in', () => {
    const logs: RoutineLog[] = [{ id: 'l', routine_id: 'w', log_date: '2026-12-28', done: true }]
    const [t] = todayTasks({ items: [], routines: [routine('w', { cadence: 'weekly', start_date: '2026-12-23' })], logs, groups: none }, day)
    expect(t!.done).toBe(true)
  })
})

describe("today's list", () => {
  it('holds what is due, left over, undated and finished today', () => {
    const items = [item('due', { scheduled_date: day }), item('late', { scheduled_date: '2026-12-01' }), item('loose'),
      item('later', { scheduled_date: '2027-01-02' }), item('ticked', { is_done: true, done_at: `${day}T09:00:00` }),
      item('old', { is_done: true, done_at: '2026-12-01T09:00:00', saved: true }), item('gone', { deleted_at: 'x' })]
    const got = todayTasks({ items, routines: [], logs: [], groups: none }, day).map(t => t.id)
    expect(got.sort()).toEqual(['due', 'late', 'loose', 'ticked'])
  })
  it('keeps a task in Main once its group is deleted', () => {
    const [t] = todayTasks({ items: [item('a', { group_id: 'gone' })], routines: [], logs: [], groups: none }, day)
    expect(t!.group).toBeNull()
  })
  it('sinks finished tasks, except while they are held', () => {
    const all = todayTasks({ items: [item('a', { is_done: true, done_at: `${day}T09:00:00`, scheduled_time: '07:00', scheduled_date: day }), item('b', { scheduled_time: '09:00', scheduled_date: day })], routines: [], logs: [], groups: none }, day)
    expect(sortTasks(all).map(t => t.id)).toEqual(['b', 'a'])
    expect(sortTasks(all, new Set(['a'])).map(t => t.id)).toEqual(['a', 'b'])
  })
})

describe('calendar', () => {
  it('draws Main tasks, starred or not, and can count everything on a day', () => {
    const all = dayTasks({
      items: [item('star', { important: true, scheduled_date: day }), item('plain', { scheduled_date: day }), item('work', { important: true, group_id: 'g', scheduled_date: day })],
      routines: [routine('daily', { important: true, start_date: day }), routine('quiet')], logs: [], groups: new Set(['g']),
    }, [day, '2026-12-31'])
    expect(all.filter(onCalendar).map(t => t.key).sort()).toEqual(['daily:2026-12-30', 'daily:2026-12-31', 'plain', 'quiet:2026-12-30', 'quiet:2026-12-31', 'star'])
    expect(all.filter(t => t.day === day).map(t => t.id).sort()).toEqual(['daily', 'plain', 'quiet', 'star', 'work'])
  })
  it('gives open tasks the room first, one-offs before repeats', () => {
    const all = dayTasks({
      items: [item('done', { is_done: true, scheduled_date: day }), item('once', { scheduled_date: day }), item('star', { important: true, scheduled_date: day })],
      routines: [routine('daily', { start_date: day })], logs: [], groups: none,
    }, [day])
    expect(calendarTasks(all).map(t => t.id)).toEqual(['star', 'once', 'daily', 'done'])
  })
  it('works out the end of a block', () => {
    expect(endTime('15:00', null)).toBe('16:00')
    expect(minutesBetween('15:00', '16:30')).toBe(90)
    expect(minutesBetween('15:00', '14:00')).toBe(60)
  })
})

describe('tiles', () => {
  it('has at least one task showing, and more columns when wider', () => {
    expect(rowsFit(3)).toBe(1)
    expect([150, 378, 500, 766].map(columnsIn)).toEqual([1, 1, 2, 3])
  })
  it('grows with its tasks', () => {
    expect(rowsFit(heightFor(5, 1))).toBeGreaterThanOrEqual(5)
    expect(heightFor(1, 1)).toBe(3)
    expect(heightFor(40, 1)).toBe(16)
  })
  it('never overlaps, and the moved tile keeps its place', () => {
    const out = settle([{ id: 'a', x: 0, y: 0, w: 1, h: 3 }, { id: 'b', x: 0, y: 1, w: 1, h: 3 }], 'b')
    expect(out).toEqual([{ id: 'a', x: 0, y: 4, w: 1, h: 3 }, { id: 'b', x: 0, y: 1, w: 1, h: 3 }])
  })
  it('lays new groups out side by side', () => {
    const out = arrange([{ id: 'main', rows: 2 }, { id: 'work', rows: 2 }, { id: 'home', rows: 2 }], {}, 3)
    expect(out.map(b => [b.x, b.y, b.w])).toEqual([[0, 0, 1], [1, 0, 1], [2, 0, 1]])
    expect(arrange([{ id: 'main', rows: 2 }], {}, 3)[0]!.w).toBe(3)
    expect(arrange([{ id: 'main', rows: 2 }, { id: 'work', rows: 2 }], {}, 2)[0]!.w).toBe(2)
  })
})
