'use client'
import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react'
import type { TaskGroup } from '../../data/db'
import { create, remove, setItemSaved, update } from '../../data/repo'
import { addDays, fmtDay, fmtTime, fmtWeekday, parseIso } from '../../domain/dates'
import { parseQuickAdd } from '../../domain/quickAdd'
import { endTime, minutesBetween, type Task } from '../../domain/tasks'
import type { Cadence } from '../../domain/streaks'
import { BookmarkIcon, CalendarIcon, ClockIcon, PlusIcon, RepeatIcon, StarIcon } from '../../shell/icons'
import { cx, Sheet, showToast } from '../../ui/kit'
import { useGrow } from '../../ui/motion'
import { removeTask } from './actions'

export type Preset = { date?: string; time?: string; group?: string | null }
export type TaskBarHandle = { open: (task?: Task, preset?: Preset) => void }

/** `date`, `time` and `end` stay undefined until picked, so what is typed ("gym friday 7am") can fill them. */
type Form = {
  text: string; date?: string | null; time?: string | null; end?: string; repeat: Cadence | null
  group: string | null; important: boolean; saved: boolean; notes: string
}
const blank = (p: Preset = {}): Form => ({ text: '', repeat: null, group: p.group ?? null, important: false, saved: false, notes: '' })
const formOf = (t: Task): Form => ({
  text: t.title, date: t.day, time: t.time, end: t.time ? endTime(t.time, t.duration) : undefined, repeat: t.repeat,
  group: t.group, important: t.important, saved: t.saved, notes: t.item?.description ?? '',
})
/** A repeating task's form shows the day it starts, not the day that was tapped. */
const firstDay = (t: Task): Task => (t.routine ? { ...t, day: t.routine.start_date ?? t.day } : t)

/** `popup`: nothing on the page until opened, then the same form in a dialog. */
export function TaskBar({ ref, today, groups, defaultDate, popup }: { ref: Ref<TaskBarHandle>; today: string; groups: TaskGroup[]; defaultDate: string; popup?: boolean }) {
  const [open, setOpenState] = useState(false)
  // Read by the focus handler, which runs before the next render.
  const isOpen = useRef(false)
  const setOpen = (v: boolean) => { isOpen.current = v; setOpenState(v) }
  const [task, setTask] = useState<Task>()
  const [preset, setPreset] = useState<Preset>({})
  const [f, setForm] = useState<Form>(blank)
  const [start, setStart] = useState('')
  const [newGroup, setNewGroup] = useState<string | null>(null)
  // Which choice is open under the row of buttons. One at a time, none to begin with.
  const [panel, setPanel] = useState<'date' | 'time' | 'more' | null>(null)
  const box = useRef<HTMLFormElement>(null)
  const name = useRef<HTMLInputElement>(null)
  useGrow(box, `${open} ${panel}`)
  const set = (p: Partial<Form>) => setForm(o => ({ ...o, ...p }))

  const reset = (t?: Task, p: Preset = {}) => {
    const next = t ? formOf(t) : blank(p)
    setTask(t)
    setPreset(p)
    setForm(next)
    setStart(JSON.stringify(next))
    setNewGroup(null)
    setPanel(next.notes ? 'more' : null)
  }
  const close = () => { setOpen(false); reset(); name.current?.blur() }
  const expand = () => { if (!isOpen.current) { reset(); setOpen(true) } }
  useImperativeHandle(ref, () => ({
    open(t, p) {
      reset(t && firstDay(t), p)
      setOpen(true)
      if (popup) return
      window.scrollTo({ top: 0, behavior: 'smooth' })
      // Editing does not raise the phone keyboard, but Escape still works.
      if (t) requestAnimationFrame(() => box.current?.focus({ preventScroll: true }))
      else name.current?.focus({ preventScroll: true })
    },
  }))

  // The dialog is on screen by now (its effect runs first), so the name can take the keyboard.
  const editing = !!task
  useEffect(() => {
    if (popup && open) (editing ? box.current : name.current)?.focus({ preventScroll: true })
  }, [popup, open, editing])

  // Tapping away from an untouched bar folds it again. A half-written task stays open.
  const untouched = !open || (JSON.stringify(f) === start && newGroup === null)
  useEffect(() => {
    // A dialog closes from its backdrop instead.
    if (popup || !open || !untouched) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) close() }
    document.addEventListener('click', away, true)
    document.addEventListener('focusin', away)
    return () => { document.removeEventListener('click', away, true); document.removeEventListener('focusin', away) }
  }, [popup, open, untouched])

  // What will be saved.
  const parsed = !task && f.text.trim() ? parseQuickAdd(f.text) : null
  const readDate = !!parsed?.date && f.date === undefined, readTime = !!parsed?.time && f.time === undefined
  const time = f.time !== undefined ? f.time : parsed?.time ?? preset.time ?? null
  const end = time ? f.end ?? endTime(time, readTime ? parsed!.durationMin ?? null : null) : null
  const picked = f.date !== undefined ? f.date : parsed?.date ?? preset.date ?? (task ? null : defaultDate || today)
  const date = picked ?? (time || f.repeat ? today : null)
  const fallback = time ? `To-do at ${fmtTime(time)}` : 'To-do'
  const title = (parsed && (readDate || readTime) ? parsed.title : f.text.trim()) || fallback
  const groupName = groups.find(g => g.id === f.group)?.name ?? 'Main'
  const dayName = (d: string | null) => (!d ? 'No date' : d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : fmtDay(d))
  const summary = [dayName(date), time && fmtTime(time), f.repeat && `${f.repeat}`, groupName].filter(Boolean).join(' · ')

  async function addGroup() {
    const n = newGroup?.trim()
    setNewGroup(null)
    if (!n) return
    const old = groups.find(g => g.name.toLowerCase() === n.toLowerCase())
    set({ group: old?.id ?? (n.toLowerCase() === 'main' ? null : await create('task_groups', { name: n })) })
  }

  async function save() {
    const minutes = time ? minutesBetween(time, end) : null
    const extra = { ...(f.group && { group_id: f.group }), ...(f.important && { important: true }) }
    if (f.repeat) {
      const v = { title, cadence: f.repeat, time_of_day: time, start_date: date ?? today, duration_min: minutes }
      if (task?.routine) {
        const r = task.routine
        // Only what changed is sent, and a start date only if it was moved.
        const was = { title: r.title, cadence: r.cadence, time_of_day: r.time_of_day ?? null, start_date: task.day, duration_min: r.duration_min ?? (r.time_of_day ? 60 : null) }
        const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => was[k as keyof typeof was] !== x))
        if ((r.group_id ?? null) !== f.group && task.group !== f.group) Object.assign(changed, { group_id: f.group })
        if (!!r.important !== f.important) Object.assign(changed, { important: f.important })
        if (Object.keys(changed).length) await update('routines', r.id, changed)
      } else {
        await create('routines', { ...v, ...extra })
        if (task) await remove('planner_items', task.id)
      }
    } else {
      const v = { title, description: f.notes.trim() || null, scheduled_date: date, scheduled_time: time, duration_min: minutes }
      if (task?.item) {
        const i = task.item
        await update('planner_items', i.id, { ...v, ...(task.group !== f.group && { group_id: f.group }), ...(!!i.important !== f.important && { important: f.important }) })
        if (!!i.saved !== f.saved) await setItemSaved({ ...i, ...v, ...extra, important: f.important, group_id: f.group }, f.saved)
      } else {
        const id = await create('planner_items', { ...v, ...extra, ...(f.saved && { saved: true }), is_done: false })
        const where = !f.group && date ? 'calendar and Main' : groupName
        showToast({ text: `Added to ${where} · ${dayName(date)}${time ? ` ${fmtTime(time)}` : ''}`, undo: () => void remove('planner_items', id) })
      }
    }
    close()
  }

  const repeatName = !f.repeat || !date ? 'No repeat' : f.repeat === 'daily' ? 'Daily' : f.repeat === 'weekly' ? `Every ${fmtWeekday(date)}` : `Monthly on ${parseIso(date).getDate()}`
  const toggle = (p: typeof panel) => setPanel(o => (o === p ? null : p))
  const pickDay = (d: string) => { set({ date: d }); setPanel(null) }
  /** One tap gives a time: the next hour today, 9 in the morning otherwise. */
  const openTime = () => {
    if (!time) { const h = new Date().getHours(); set({ time: `${String(date === today ? Math.min(h + 1, 22) : 9).padStart(2, '0')}:00`, end: undefined }) }
    setPanel(o => (o === 'time' && time ? null : 'time'))
  }

  const form = (
    <form ref={box} tabIndex={-1} aria-label={task ? 'Edit task' : 'New task'} onSubmit={e => { e.preventDefault(); if (!open && !f.text.trim()) { expand(); name.current?.focus() } else void save() }}
      onKeyDown={e => { if (e.key === 'Escape') close() }}
      className={cx('border outline-none! transition-[border-radius,border-color] duration-200 focus-within:border-ink/60', popup ? 'rounded-3xl border-ink/30 p-2' : cx('mb-3 bg-card p-2', open ? 'rounded-3xl border-ink/30' : 'rounded-[2rem] border-ink/20'))}>
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto_auto] items-center gap-x-2">
        <span aria-hidden className="grid place-items-center text-dim"><PlusIcon /></span>
        <input ref={name} aria-label="Task name" enterKeyHint="done" maxLength={300} value={f.text} onFocus={expand} onClick={expand}
          onChange={e => set({ text: e.target.value })} placeholder={open ? 'Name (optional)' : 'Add a task'}
          /* The whole bar lights up instead of a box around the words. */
          className="min-h-11 w-full bg-transparent text-base text-ink outline-none! placeholder:text-dim" />
        {!open && <button type="button" aria-label={`New task: ${summary}. Change`} onClick={() => { expand(); name.current?.focus() }}
          className="min-h-9 rounded-full border border-ink/25 bg-ink/10 px-3 text-xs whitespace-nowrap">{dayName(date)}<span className="max-md:hidden">{summary.slice(dayName(date).length)}</span></button>}
        <button type="submit" className="col-start-4 row-start-1 min-h-10 rounded-full bg-ink px-5 text-sm font-semibold text-inv">{task ? 'Save' : 'Add'}</button>
      </div>
      {open && (
        <div className={cx('rise space-y-2 pt-2', !popup && 'md:pl-12')}>
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip on={false} open={panel === 'date'} onClick={() => toggle('date')}><CalendarIcon />{dayName(date)}</Chip>
            <Chip on={false} open={panel === 'time'} onClick={openTime}><ClockIcon />{time ? `${fmtTime(time)} – ${fmtTime(end!)}` : 'All day'}</Chip>
            <Select label="Repeat" value={f.repeat ?? ''} onPick={v => set({ repeat: (v || null) as Cadence | null })}
              shown={<><RepeatIcon />{repeatName}</>}>
              {!task?.routine && <option value="">No repeat</option>}
              <option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option>
            </Select>
            {newGroup === null ? (
              <Select label="Group" value={f.group ?? ''} onPick={v => (v === '+' ? setNewGroup('') : set({ group: v || null }))} shown={groupName}>
                <option value="">Main</option>
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                <option value="+">+ New group…</option>
              </Select>
            ) : (
              <input autoFocus aria-label="New group name" maxLength={40} value={newGroup} onChange={e => setNewGroup(e.target.value)} onBlur={() => void addGroup()}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void addGroup() } if (e.key === 'Escape') { e.stopPropagation(); setNewGroup(null) } }}
                placeholder="Group name" className="min-h-10 w-32 rounded-full border border-ink/60 bg-transparent px-3 text-sm outline-none md:min-h-9" />
            )}
            <Chip on={f.important} label="Important" title="Important" onClick={() => set({ important: !f.important })}><StarIcon filled={f.important} /></Chip>
            {!f.repeat && <Chip on={false} open={panel === 'more'} label="More: keep and notes" title="Keep and notes" onClick={() => toggle('more')}>{f.saved && <BookmarkIcon filled />}•••</Chip>}
            <span className="ml-auto flex md:gap-1">
              {task && <Quiet onClick={() => { close(); void removeTask(task) }}>Delete</Quiet>}
              <Quiet onClick={close}>Cancel</Quiet>
            </span>
          </div>
          {panel === 'date' && (
            <div className="rise flex flex-wrap items-center gap-1.5">
              <Chip on={date === today} onClick={() => pickDay(today)}>Today</Chip>
              <Chip on={date === addDays(today, 1)} onClick={() => pickDay(addDays(today, 1))}>Tomorrow</Chip>
              <Picker label="Pick a date" type="date" on={!!date && date !== today && date !== addDays(today, 1)} value={date ?? ''} onPick={pickDay}><CalendarIcon />Pick</Picker>
            </div>
          )}
          {panel === 'time' && time && (
            <div className="rise flex flex-wrap items-center gap-1.5">
              <TimeInput aria-label="From" value={time} onChange={e => set({ time: e.target.value || null, end: e.target.value ? endTime(e.target.value, minutesBetween(time, end)) : undefined })} />
              <span className="text-xs text-dim">to</span>
              <TimeInput aria-label="To" value={end ?? ''} onChange={e => set({ time, end: e.target.value || undefined })} />
              <Chip on={false} onClick={() => { set({ time: null, end: undefined }); setPanel(null) }}>All day</Chip>
            </div>
          )}
          {panel === 'more' && !f.repeat && (
            <div className="rise space-y-1.5">
              <Chip on={f.saved} title="Keep: not erased once done" onClick={() => set({ saved: !f.saved })}><BookmarkIcon filled={f.saved} />Keep</Chip>
              <textarea rows={2} aria-label="Notes" placeholder="Notes" value={f.notes} onChange={e => set({ notes: e.target.value })} className="w-full rounded-xl border border-ink/25 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-dim" />
            </div>
          )}
          {/* Said only when it is not obvious from the buttons. */}
          <p aria-live="polite" className="text-xs text-dim empty:hidden">
            {parsed && (readDate || readTime) && <>Saves as <b className="text-ink">{title}</b></>}
            {task?.routine && 'Changes apply to every repeat.'}
          </p>
        </div>
      )}
    </form>
  )
  if (!popup) return form
  // A half-written task is not lost to a stray tap outside.
  return open ? <Sheet title={task ? 'Edit task' : 'New task'} onClose={() => { if (untouched) close() }}>{form}</Sheet> : null
}

const chip = (on: boolean, open?: boolean) => cx('flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-full border px-2.5 text-sm whitespace-nowrap md:min-h-9 md:px-3', on ? 'border-ink bg-ink font-semibold text-inv' : cx('bg-ink/10', open ? 'border-ink' : 'border-ink/25'))
const Chip = ({ on, open, label, title, onClick, children }: { on: boolean; open?: boolean; label?: string; title?: string; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-pressed={open === undefined ? on : undefined} aria-expanded={open} aria-label={label} title={title} onClick={onClick} className={chip(on, open)}>{children}</button>
)
const Quiet = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="min-h-10 px-1 text-sm text-dim hover:text-ink md:min-h-9 md:px-2">{children}</button>
)
/** A button showing the current choice; tapping it opens the device's own list. */
const Select = ({ label, value, onPick, shown, children }: { label: string; value: string; onPick: (v: string) => void; shown: ReactNode; children: ReactNode }) => (
  <label className={cx(chip(false), 'relative cursor-pointer focus-within:border-ink')}>
    {shown}
    <select aria-label={label} value={value} onChange={e => onPick(e.target.value)} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0">{children}</select>
  </label>
)
/** A small round control that opens the device's own date picker. */
function Picker({ label, type, on, value, onPick, children }: { label: string; type: 'date'; on: boolean; value: string; onPick: (v: string) => void; children: ReactNode }) {
  return (
    <label className={cx(chip(on), 'relative cursor-pointer focus-within:outline focus-within:outline-dim')}>
      {children}
      <input type={type} aria-label={label} value={value} onChange={e => e.target.value && onPick(e.target.value)}
        onClick={e => { try { e.currentTarget.showPicker() } catch { /* the field still works by typing */ } }}
        className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  )
}
const TimeInput = (p: ComponentProps<'input'>) => <input type="time" {...p} className="min-h-10 rounded-full border border-ink/30 bg-ink/10 px-3 text-sm text-ink outline-none focus:border-ink" />
