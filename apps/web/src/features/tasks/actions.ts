/** What can be done to a task, whether it happens once or repeats. */
import { db } from '../../data/db'
import { remove, restore, setItemDone, setRoutineDone } from '../../data/repo'
import { today } from '../../domain/dates'
import { periodOf } from '../../domain/streaks'
import type { Task } from '../../domain/tasks'
import { showToast } from '../../ui/kit'

/** A repeating task can be ticked once its day, week or month has arrived. */
export const canTick = (t: Task) => !t.repeat || periodOf(t.repeat, t.day!) <= periodOf(t.repeat, today())

export async function setDone(t: Task, done: boolean) {
  if (!t.repeat) return setItemDone(t.id, done)
  if (done) return void await setRoutineDone(t.id, t.day! < today() ? t.day! : today(), true)
  const period = periodOf(t.repeat, t.day!)
  const logs = await db.routine_logs.where('routine_id').equals(t.id).toArray()
  for (const l of logs) if (l.done && periodOf(t.repeat, l.log_date) === period) await setRoutineDone(t.id, l.log_date, false)
}

export async function removeTask(t: Task) {
  const table = t.repeat ? 'routines' : 'planner_items'
  await remove(table, t.id)
  showToast({ text: t.repeat ? 'Repeating task deleted' : 'Deleted', undo: () => void restore(table, t.id) })
}
