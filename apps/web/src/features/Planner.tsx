'use client'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { db, type Note, type PlannerItem } from '../data/db'
import { create, remove, restore, setItemDone, setItemSaved, update } from '../data/repo'
import { layoutDay } from '../domain/calendarLayout'
import { addDays, addMonths, fmtDay, fmtDuration, fmtFull, fmtMonth, fmtTime, fmtWeekday, fromMin, iso, monthGrid, weekDays } from '../domain/dates'
import { parseQuickAdd, splitDump, type Parsed } from '../domain/quickAdd'
import { calendarTasks, dayTasks, fromItem, sortTasks, todayTasks, type Task } from '../domain/tasks'
import { useAddAction } from '../shell/addAction'
import { BookmarkIcon, PlusIcon, RepeatIcon } from '../shell/icons'
import { Button, Card, Check, cx, inputClass, Page, Segmented, Sheet, showToast, useNow } from '../ui/kit'
import { canTick, setDone } from './tasks/actions'
import { Board, TaskRow, type RowActions } from './tasks/Board'
import { TaskBar, type TaskBarHandle } from './tasks/TaskBar'

type Draft = Omit<PlannerItem, 'id'>
const toDraft = (p: Parsed): Draft => ({ title: p.title, description: null, scheduled_date: p.date ?? null, scheduled_time: p.time ?? null, duration_min: p.durationMin ?? null, is_done: false })
const describe = (p: { scheduled_date?: string | null; scheduled_time?: string | null; duration_min?: number | null }) =>
  [p.scheduled_date ? fmtFull(p.scheduled_date) : 'No date', p.scheduled_date && (p.scheduled_time ? fmtTime(p.scheduled_time) : 'all day'), p.scheduled_time && fmtDuration(p.duration_min ?? 60)].filter(Boolean).join(' · ')
const toggle = (i: PlannerItem) => void setItemDone(i.id, !i.is_done)
const live = <T extends { deleted_at?: string | null }>(x: T[]) => x.filter(r => !r.deleted_at)

/** What a day holds beyond what is drawn. */
const More = ({ n, onClick }: { n: number; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="min-h-10 w-full px-1.5 text-left text-xs text-dim hover:text-ink md:min-h-7">+{n} more</button>
)

/** A calendar block: one task on one day. */
type CalItem = { id: string; title: string; scheduled_date: string; scheduled_time: string | null; duration_min: number | null; is_done: boolean; task: Task }
const toCal = (t: Task): CalItem => ({ id: t.key, title: t.title, scheduled_date: t.day!, scheduled_time: t.time, duration_min: t.duration, is_done: t.done, task: t })
const EMPTY: ReadonlySet<string> = new Set()

type View = 'day' | 'week' | 'month'
export default function Planner({ active, tab, openList }: { active: boolean; tab: 'list' | 'calendar' | 'notes'; openList: () => void }) {
  const now = useNow()
  const [day, setDay] = useState(now.date)
  const [view, setView] = useState<View>(() => (matchMedia('(max-width: 767px)').matches ? 'day' : 'week'))
  const [arranging, setArranging] = useState(false)
  const [held, setHeld] = useState(EMPTY)
  const [bouncing, setBouncing] = useState(EMPTY)
  const bar = useRef<TaskBarHandle>(null)
  const [listing, setListing] = useState<string | null>(null)
  const [lit, setLit] = useState<string>()
  useEffect(() => {
    if (!lit) return
    const t = setTimeout(() => setLit(undefined), 2500)
    return () => clearTimeout(t)
  }, [lit])
  const step = (n: number) => setDay(view === 'month' ? addMonths(day, n) : addDays(day, view === 'week' ? 7 * n : n))
  // Tapping the date range, or Today when already there, switches between the week and the month.
  const flip = () => setView(view === 'month' ? 'week' : 'month')
  const data = useLiveQuery(async () => {
    const [items, routines, logs, groups] = await Promise.all([db.planner_items.toArray(), db.routines.toArray(), db.routine_logs.toArray(), db.task_groups.toArray()])
    const named = live(groups).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
    return { items, routines, logs, groups: new Set(named.map(g => g.id)), named }
  })
  const today = data ? todayTasks(data, now.date) : []
  const range = view === 'month' ? monthGrid(day) : weekDays(day)
  const every = data && tab === 'calendar' ? dayTasks(data, range) : []
  const calendar = calendarTasks(every, held).map(toCal)

  // Ticked tasks stay put until the ticking pauses, then drop to the bottom together with a bounce.
  // Dropping them one by one would move rows under the finger.
  const waiting = useRef(new Set<string>())
  const settling = useRef<ReturnType<typeof setTimeout>[]>([])
  const tick = (t: Task, done: boolean) => {
    settling.current.forEach(clearTimeout)
    if (done) waiting.current.add(t.key)
    else waiting.current.delete(t.key)
    setHeld(new Set(waiting.current))
    setBouncing(EMPTY)
    if (waiting.current.size) settling.current = [
      setTimeout(() => { setBouncing(new Set(waiting.current)); setHeld(EMPTY); waiting.current.clear() }, 2500),
      setTimeout(() => setBouncing(EMPTY), 3100),
    ]
    void setDone(t, done)
  }
  const star = (t: Task) => void update(t.repeat ? 'routines' : 'planner_items', t.id, { important: !t.important })
  const keep = (t: Task) => { if (t.item) void setItemSaved(t.item, !t.saved) }
  const edit = (t: Task) => bar.current?.open(t)
  const row: RowActions = { today: now.date, lit, held, bouncing, tick, edit, star, keep }
  // Today's full list is the List tab; any other day opens over the calendar.
  const more = (d: string) => (d === now.date ? openList() : setListing(d))
  // Tapping a task on the calendar shows it in its list. Editing is one more tap there.
  const locate = (t: Task) => { setLit(t.key); more(t.day!) }
  // The bar can take the keyboard only once the sheet has closed.
  const fromSheet = (run: () => void) => { setListing(null); requestAnimationFrame(run) }
  const editItem = (i: PlannerItem) => edit(fromItem(i, data?.groups ?? EMPTY))

  const week = weekDays(day)
  const title = tab === 'notes' ? undefined : tab === 'list' ? "Today's plan" : (
    <button type="button" onClick={flip} aria-label="Switch between week and month" className="min-h-11 whitespace-nowrap text-left text-base md:text-xl">
      {view === 'month' ? fmtMonth(day) : view === 'week' ? `${fmtDay(week[0]!)} – ${fmtDay(week[6]!)}` : fmtFull(day)} <span aria-hidden className="text-sm text-dim">▾</span>
    </button>
  )
  useAddAction(active && tab !== 'notes', 'Add to plan', () => bar.current?.open(undefined, tab === 'calendar' ? { date: day } : {}))
  const views = <Segmented value={view} onChange={setView} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month']]} />
  const rightSide = <>
      {tab === 'list' && today.length > 0 && <span className="num text-xs">{today.filter(t => t.done).length} of {today.length} done</span>}
      {tab === 'list' && <Button className="px-3" aria-pressed={arranging} onClick={() => setArranging(!arranging)}>{arranging ? 'Done' : 'Arrange'}</Button>}
      {tab === 'calendar' && <>
        <Button aria-label={`Previous ${view}`} className="px-3" onClick={() => step(-1)}>‹</Button>
        <Button className="px-3" onClick={() => (day === now.date ? flip() : setDay(now.date))}>Today</Button>
        <Button aria-label={`Next ${view}`} className="px-3" onClick={() => step(1)}>›</Button>
        {/* One row on a wide screen, so the hours get the height. */}
        <div className="w-56 max-md:hidden">{views}</div>
      </>}
    </>
  return (
    <Page title={title} right={tab === 'notes' ? undefined : rightSide}>
      {tab === 'calendar' && <div className="mb-3 md:hidden">{views}</div>}
      {tab !== 'notes' && <TaskBar ref={bar} popup={tab === 'calendar'} today={now.date} groups={data?.named ?? []} defaultDate={tab === 'calendar' ? day : now.date} />}
      {tab === 'list' && data && <>
        <Board tasks={today} groups={data.named} arranging={arranging} onAdd={group => bar.current?.open(undefined, { group })} {...row} />
        <div className="mt-3 grid items-start gap-3 lg:grid-cols-3"><Saved onEdit={editItem} /><History today={now.date} onEdit={editItem} /><BrainDump /></div>
      </>}
      {tab === 'calendar' && <Calendar view={view} day={day} now={now} setDay={setDay} openDay={d => { setDay(d); setView('day') }} active={active} items={calendar} every={every} onMore={more}
        onOpen={i => locate(i.task)} onToggle={(i, done) => tick(i.task, done)} onSlot={(date, time) => bar.current?.open(undefined, { date, time })} />}
      {tab === 'notes' && <Notes active={active} />}
      {listing && data && <DayList date={listing} tasks={dayTasks(data, [listing])} groups={data.named} {...row}
        edit={t => fromSheet(() => edit(t))} onAdd={() => fromSheet(() => bar.current?.open(undefined, { date: listing }))} onClose={() => setListing(null)} />}
    </Page>
  )
}

/** Every task of one day, under its group. */
function DayList({ date, tasks, groups, onAdd, onClose, ...a }: RowActions & { date: string; tasks: Task[]; groups: { id: string; name: string }[]; onAdd: () => void; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { body.current?.querySelector(`[data-flip="${a.lit && CSS.escape(a.lit)}"]`)?.scrollIntoView({ block: 'center' }) }, [])
  return (
    <Sheet title={fmtFull(date)} onClose={onClose}>
      <div ref={body} className="space-y-3">
      {!tasks.length && <p className="text-sm text-dim">Nothing on this day.</p>}
      {[{ id: null, name: 'Main' }, ...groups].map(g => {
        const list = sortTasks(tasks.filter(t => t.group === g.id), a.held)
        return !!list.length && (
          <section key={g.id ?? 'main'}>
            <h3 className="text-xs font-semibold text-dim">{g.name}</h3>
            <ul className="divide-y divide-line">{list.map(t => <TaskRow key={t.key} task={t} full {...a} />)}</ul>
          </section>
        )
      })}
      </div>
      <div className="flex justify-between"><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={onAdd}>+ Add to this day</Button></div>
    </Sheet>
  )
}

/** A card that can be folded to its title. */
function Drop({ title, note, children }: { title: string; note: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <Card>
      <h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-sm font-semibold">
          <span className="flex-1">{title}</span>
          <span className="num text-xs font-normal text-dim">{note}</span>
          <span aria-hidden className={cx('text-dim transition-transform', open && 'rotate-180')}>▾</span>
        </button>
      </h2>
      {open && children}
    </Card>
  )
}
/** Tasks you chose to keep. They are never cleared. */
function Saved({ onEdit }: { onEdit: (i: PlannerItem) => void }) {
  const saved = useLiveQuery(async () => (await db.planner_items.toArray())
    .filter(i => i.saved && !i.deleted_at)
    .sort((a, b) => Number(a.is_done) - Number(b.is_done) || a.title.localeCompare(b.title)))
  if (!saved) return null
  return (
    <Drop title="Kept" note={saved.length || ''}>
      {saved.length ? <ul className="divide-y divide-line">{saved.map(i => <ItemRow key={i.id} item={i} onEdit={onEdit} />)}</ul>
        : <p className="px-4 pb-3 text-sm text-dim">Open a group and tap the bookmark on a task to keep it here. Other finished tasks are erased the next day.</p>}
    </Drop>
  )
}
/** Finished items, newest first, under the day they were finished. */
function History({ today, onEdit }: { today: string; onEdit: (i: PlannerItem) => void }) {
  const [count, setCount] = useState(5)
  const done = useLiveQuery(async () => (await db.planner_items.toArray())
    .filter(i => i.is_done && !i.deleted_at)
    .map(item => ({ item, at: new Date(item.done_at ?? item.updated_at ?? item.created_at ?? Date.now()) }))
    .sort((a, b) => b.at.getTime() - a.at.getTime()))
  if (!done?.length) return null
  const shown = done.slice(0, count), doneToday = done.filter(d => iso(d.at) === today).length
  const groups = new Map<string, typeof shown>()
  for (const d of shown) groups.set(iso(d.at), [...(groups.get(iso(d.at)) ?? []), d])
  return (
    <Drop title="History" note={`${doneToday} done today`}>
      {[...groups].map(([d, rows]) => (
        <section key={d}>
          <h3 className="num border-y border-line bg-soft px-4 py-1.5 text-xs text-dim">{d === today ? 'Today' : d === addDays(today, -1) ? 'Yesterday' : fmtFull(d)}</h3>
          <ul className="divide-y divide-line">{rows.map(({ item, at }) => <ItemRow key={item.id} item={item} onEdit={onEdit} doneAt={`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`} />)}</ul>
        </section>
      ))}
      {shown.length < done.length && <Button kind="ghost" className="w-full" onClick={() => setCount(count + 5)}>Show older</Button>}
    </Drop>
  )
}
function ItemRow({ item, onEdit, showDate, doneAt }: { item: PlannerItem; onEdit: (i: PlannerItem) => void; showDate?: boolean; doneAt?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="px-4">
      <div className="flex min-h-12 items-center">
        <Check label={item.title} checked={item.is_done} onChange={() => toggle(item)} />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cx('flex min-h-11 flex-1 items-center gap-2 text-left text-sm', item.is_done && 'text-dim line-through')}>
          {showDate && <span className="num text-xs text-dim">{fmtDay(item.scheduled_date!)}</span>}
          {item.scheduled_time && !doneAt && <span className="num text-xs">{item.scheduled_time}</span>}
          <span className="flex-1 break-words">{item.title}</span>
          {doneAt && <span className="num text-xs no-underline">{doneAt}</span>}
          <span aria-hidden className={cx('text-dim transition-transform', open && 'rotate-180')}>▾</span>
        </button>
        <button type="button" aria-label={item.saved ? `Stop keeping ${item.title}` : `Keep ${item.title}`} aria-pressed={!!item.saved} title={item.saved ? 'Kept' : 'Keep'}
          onClick={() => void setItemSaved(item, !item.saved)} className={cx('-mr-3 grid size-11 shrink-0 place-items-center', item.saved ? 'text-ink' : 'text-dim')}><BookmarkIcon filled={item.saved} /></button>
      </div>
      {open && (
        <div className="pb-3 pl-8">
          <p className="mb-3 whitespace-pre-wrap text-sm text-dim">{item.description || 'No description.'}</p>
          <div className="flex gap-2">
            <Button onClick={() => onEdit(item)}>Edit</Button>
            <Button onClick={async () => { await remove('planner_items', item.id); showToast({ text: 'Deleted', undo: () => void restore('planner_items', item.id) }) }}>Delete</Button>
          </div>
        </div>
      )}
    </li>
  )
}
/** Empty your mind in one go: a line each, checked once, then they are tasks. */
function BrainDump() {
  const [open, setOpen] = useState(false)
  // Kept when the popup is closed, so half a list is not lost.
  const [text, setText] = useState('')
  const [rows, setRows] = useState<{ on: boolean; text: string }[] | null>(null)
  const close = () => { setOpen(false); setRows(null) }
  async function add() {
    const picked = rows!.filter(r => r.on && r.text.trim())
    for (const r of picked) await create('planner_items', toDraft(parseQuickAdd(r.text)))
    close()
    setText('')
    showToast({ text: `${picked.length} added` })
  }
  return (
    <Card>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-sm font-semibold">
        <span className="flex-1">Clear your head</span><PlusIcon />
      </button>
      {open && (
        <Sheet title={rows ? 'Check before adding' : 'Clear your head'} onClose={close}>
          {rows ? <>
            <ul className="divide-y divide-line">
              {rows.map((r, i) => {
                const set = (p: Partial<typeof r>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)))
                return (
                  <li key={i} className="flex items-start py-2">
                    <Check label={`Include ${r.text}`} checked={r.on} onChange={on => set({ on })} />
                    <div className="flex-1"><input aria-label="Item text" className={inputClass} value={r.text} onChange={e => set({ text: e.target.value })} />
                      <p className="pt-1 text-xs text-dim">{describe(toDraft(parseQuickAdd(r.text)))}</p></div>
                  </li>
                )
              })}
            </ul>
            <div className="flex gap-2"><Button onClick={() => setRows(null)}>Back</Button>
              <Button kind="primary" className="flex-1" onClick={() => void add()}>Add {rows.filter(r => r.on).length} items</Button></div>
          </> : <>
            <p className="text-xs text-dim">One thing per line. Anything with a date or time lands in your plan.</p>
            <textarea rows={6} aria-label="Brain dump" className={cx(inputClass, 'py-2')} value={text} onChange={e => setText(e.target.value)} placeholder={'dentist tue 4pm\ngym tomorrow 7am\nbuy groceries'} />
            <div className="flex gap-2"><Button onClick={close}>Close</Button>
              <Button kind="primary" className="flex-1" disabled={!text.trim()} onClick={() => setRows(splitDump(text).map(t => ({ on: true, text: t })))}>Sort it</Button></div>
          </>}
        </Sheet>
      )}
    </Card>
  )
}

const HOUR = 48
type CalProps = {
  view: View; day: string; now: { date: string; min: number }; items: CalItem[]; every: Task[]; active: boolean; onMore: (d: string) => void
  setDay: (d: string) => void; openDay: (d: string) => void; onOpen: (i: CalItem) => void
  onToggle: (i: CalItem, done: boolean) => void; onSlot: (date: string, time?: string) => void
}
function Calendar({ view, day, now, items, every, setDay, openDay, onOpen, onToggle, onSlot, onMore, active }: CalProps) {
  const week = weekDays(day), range = view === 'month' ? monthGrid(day) : week
  const touch = useRef(0)
  const on = (d: string) => items.filter(i => i.scheduled_date === d)
  // How many of a day's open tasks are not drawn. Daily repeats are left out, or every day would say "+1 more".
  const counted = (t: Task) => !t.done && t.repeat !== 'daily'
  const hidden = (d: string, drawn: readonly CalItem[]) => every.filter(t => t.day === d && counted(t)).length - drawn.filter(i => counted(i.task)).length
  const hint = !items.length && <p className="pb-2 text-xs text-dim">The calendar shows Main tasks. None on these days.</p>
  // Every-day repeats would fill each square of the month, so they are named once above it.
  const daily = [...new Set(items.filter(i => i.task.repeat === 'daily').map(i => i.title))]

  if (view === 'month') return (
    <div>
      {hint}
      {!!daily.length && <p className="flex items-center gap-1.5 pb-2 text-xs text-dim"><RepeatIcon className="size-3.5" />Every day: {daily.join(', ')}</p>}
      <div className="num grid grid-cols-7 pb-1 text-center text-[12px] uppercase text-dim">{week.map(d => <span key={d}>{fmtWeekday(d)}</span>)}</div>
      <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-line">
        {range.map((d, i) => {
          const list = on(d).filter(i => i.task.repeat !== 'daily'), outside = d.slice(0, 7) !== day.slice(0, 7)
          const rest = hidden(d, list.slice(0, 3)), dots = hidden(d, list.slice(0, 4))
          return (
            <div key={d} className={cx('relative min-h-16 min-w-0 border-line p-1 md:min-h-28', i % 7 > 0 && 'border-l', i > 6 && 'border-t', outside && 'opacity-40')}>
              {/* The whole square opens the day; items sit above it. */}
              <button type="button" aria-label={`${fmtFull(d)}, ${list.length} shown${dots > 0 ? `, ${dots} more` : ''}`} onClick={() => openDay(d)} className="absolute inset-0" />
              <span className={cx('num pointer-events-none relative grid size-7 place-items-center rounded-md text-sm', d === now.date && '!rounded-full bg-ink font-bold text-inv')}>{Number(d.slice(8))}</span>
              <span className="pointer-events-none relative mt-1 flex flex-wrap gap-0.5 md:hidden">{list.slice(0, 4).map(x => <i key={x.id} className={cx('size-1.5 rounded-full', x.is_done ? 'bg-dim/50' : 'bg-ink')} />)}{dots > 0 && <span className="num text-[11px] leading-none text-dim">+{dots}</span>}</span>
              <div className="relative hidden space-y-0.5 md:block">
                {list.slice(0, 3).map(x => <button key={x.id} type="button" onClick={() => onOpen(x)} className={cx('block w-full truncate rounded border border-line bg-card px-1.5 py-0.5 text-left text-xs', x.is_done && 'text-dim line-through')}>{x.scheduled_time && <span className="num mr-1 text-dim">{x.scheduled_time}</span>}{x.title}</button>)}
                {rest > 0 && <More n={rest} onClick={() => onMore(d)} />}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )

  const strip = (
    <div className={cx('flex border-b border-line pb-2', view === 'week' && 'md:pl-12')}
      onTouchStart={e => { touch.current = e.touches[0]!.clientX }}
      onTouchEnd={e => { const dx = e.changedTouches[0]!.clientX - touch.current; if (Math.abs(dx) > 60) setDay(addDays(day, dx < 0 ? 7 : -7)) }}>
      {week.map(d => {
        const lit = view === 'day' ? d === day : d === now.date
        return (
          <button key={d} type="button" aria-label={fmtFull(d)} aria-pressed={d === day} onClick={() => (view === 'day' ? setDay(d) : openDay(d))}
            className={cx('num flex min-h-14 flex-1 flex-col items-center justify-center rounded-lg', lit ? (d === now.date ? 'bg-ink text-inv' : 'pick') : d === now.date && 'outline outline-1 -outline-offset-1 outline-dim')}>
            <span className="text-[12px] uppercase opacity-70">{fmtWeekday(d)}</span>
            <span className="text-base font-bold">{Number(d.slice(8))}</span>
            <i className={cx('size-1 rounded-full', on(d).length ? 'bg-current' : 'bg-transparent')} />
          </button>
        )
      })}
    </div>
  )
  const grid = { on, hidden, now, onOpen, onSlot, onMore, active }
  if (view === 'day') return <div>{hint}<HourGrid days={[day]} head={strip} {...grid} /></div>
  return (
    <>
      {hint}
      <div className="max-md:hidden"><HourGrid days={week} head={strip} {...grid} /></div>
      {/* Seven columns do not fit a phone, so the week is a list there. */}
      <div className="space-y-2 md:hidden">
        {week.map(d => (
          <Card key={d}>
            <button type="button" onClick={() => openDay(d)} className="flex min-h-11 w-full items-center justify-between px-4 text-sm font-semibold">
              <span>{fmtFull(d)}{d === now.date && <span className="ml-2 rounded pick px-1.5 py-0.5 text-xs">Today</span>}</span><span aria-hidden className="text-dim">›</span>
            </button>
            {on(d).map(i => (
              <div key={i.id} className="flex items-center border-t border-line px-4">
                <Check label={i.title} checked={i.is_done} disabled={!canTick(i.task)} onChange={done => onToggle(i, done)} />
                <button type="button" onClick={() => onOpen(i)} className={cx('flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left text-sm', i.is_done && 'text-dim line-through')}>
                  <span className="num w-14 shrink-0 text-xs text-dim">{i.scheduled_time ?? 'all day'}</span><span className="truncate">{i.title}</span></button>
              </div>
            ))}
            {hidden(d, on(d)) > 0 && <div className="border-t border-line px-3"><More n={hidden(d, on(d))} onClick={() => onMore(d)} /></div>}
          </Card>
        ))}
      </div>
    </>
  )
}
type GridProps = {
  head: React.ReactNode; days: string[]; on: (d: string) => CalItem[]; hidden: (d: string, drawn: readonly CalItem[]) => number; now: { date: string; min: number }
  onOpen: (i: CalItem) => void; onSlot: (date: string, time?: string) => void; onMore: (d: string) => void; active: boolean
}
function HourGrid({ head, days, on, hidden, now, onOpen, onSlot, onMore, active }: GridProps) {
  const grid = useRef<HTMLDivElement>(null)
  // The all-day row is folded to two tasks. Opened, it folds again by itself.
  const [open, setOpen] = useState(false)
  const allDayRow = useRef<HTMLDivElement>(null)
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const foldSoon = () => { clearTimeout(idle.current); idle.current = setTimeout(() => setOpen(false), 4000) }
  useEffect(() => {
    if (!open) return
    // A finger has already left by the time the row opens.
    if (!matchMedia('(hover: hover)').matches) foldSoon()
    // After the click has done its work, so the hours do not move under it.
    const away = (e: Event) => { if (!allDayRow.current?.contains(e.target as Node)) setTimeout(() => setOpen(false)) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('click', away, true)
    document.addEventListener('keydown', escape)
    return () => { clearTimeout(idle.current); document.removeEventListener('click', away, true); document.removeEventListener('keydown', escape) }
  }, [open])
  const startMin = useRef(now.min)
  useEffect(() => {
    if (active) grid.current?.scrollTo(0, Math.max(0, (startMin.current / 60 - 1) * HOUR))
  }, [active])
  const cols = { gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))` }
  const columns = (render: (d: string) => React.ReactNode) => days.map(d => (
    <div key={d} className={cx('relative min-w-0 border-l border-line', days.length > 1 && d === now.date && 'bg-ink/[0.04]')}>{render(d)}</div>
  ))
  return (
    // Days, all-day row and hours share one scroller, so a scrollbar cannot push their columns out of line.
    <div ref={grid} className="h-[calc(100dvh-21rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))] min-h-80 overflow-y-auto overscroll-contain [scrollbar-width:thin] md:h-[calc(100dvh-14rem)]">
      <div className="glass sticky top-0 z-[5]">
      {head}
      <div ref={allDayRow} style={cols} onPointerEnter={() => clearTimeout(idle.current)}
        onPointerLeave={() => { if (open) foldSoon() }}
        className={cx('grid border-b border-line', open ? 'max-h-[calc(100dvh-28rem)] overflow-y-auto [scrollbar-width:none] md:max-h-[calc(100dvh-20rem)]' : 'cursor-pointer')}
        onClick={() => setOpen(true)}>
        <button type="button" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(!open) }} className="num flex items-start gap-0.5 pt-3 text-left text-[12px] text-dim">
          all day<span aria-hidden className={cx('transition-transform', open && 'rotate-180')}>▾</span>
        </button>
        {columns(d => {
          const untimed = on(d).filter(i => !i.scheduled_time)
          const allDay = open ? untimed : untimed.slice(0, 2)
          // Daily repeats folded away are counted too: opening the row shows them.
          const rest = hidden(d, [...allDay, ...on(d).filter(i => i.scheduled_time)]) + untimed.slice(allDay.length).filter(i => !i.is_done && i.task.repeat === 'daily').length
          return (
            <div className={cx('min-h-11 space-y-1 p-1', open && 'cursor-pointer')} onClick={e => open && e.target === e.currentTarget && onSlot(d)}>
              {allDay.map(i => (
                <button key={i.id} type="button" onClick={e => { e.stopPropagation(); onOpen(i) }} className={cx('block min-h-11 w-full truncate rounded-md border border-line bg-card px-2 text-left text-xs md:min-h-7', i.is_done && 'text-dim line-through')}>{i.title}</button>
              ))}
              {/* Folded, the click falls through to the row and opens it. */}
              {rest > 0 && <More n={rest} onClick={() => { if (open) onMore(d) }} />}
            </div>
          )
        })}
      </div>
      </div>
        <div className="relative grid" style={{ ...cols, height: 24 * HOUR }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, h) => <span key={h} className="num absolute -translate-y-1/2 text-[12px] text-dim" style={{ top: (h + 1) * HOUR }}>{(h + 1) % 12 || 12}{h + 1 < 12 ? 'am' : 'pm'}</span>)}
          </div>
          {columns(d => (
            <div className="absolute inset-0 cursor-pointer" onClick={e => {
              // An empty slot starts a task at that half hour.
              if (e.target !== e.currentTarget) return
              const min = Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR * 2) * 30
              onSlot(d, fromMin(Math.max(0, Math.min(1410, min))))
            }} style={{ background: `repeating-linear-gradient(#0000 0 ${HOUR - 1}px, var(--color-line) ${HOUR - 1}px ${HOUR}px)` }}>
              {layoutDay(on(d), 35).map(b => (
                <button key={b.item.id} type="button" onClick={() => onOpen(b.item)}
                  className={cx('absolute flex flex-col overflow-hidden rounded-md border border-dim/50 bg-soft px-2 py-1 text-left text-xs', b.item.is_done && 'text-dim line-through')}
                  style={{ top: (b.start / 60) * HOUR, height: Math.max(28, ((b.end - b.start) / 60) * HOUR - 2), left: `calc(${(b.col / b.cols) * 100}% + 2px)`, width: `calc(${100 / b.cols}% - 4px)` }}>
                  <span className="truncate font-semibold">{b.item.title}</span>
                  {b.end - b.start >= 55 && <span className="truncate text-dim">{fmtTime(b.item.scheduled_time!)} · {fmtDuration(b.item.duration_min ?? 60)}</span>}
                </button>
              ))}
              {d === now.date && <div aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-ink" style={{ top: (now.min / 60) * HOUR }}><i className="absolute -left-1 -top-[3px] size-2 rounded-full bg-ink" /></div>}
            </div>
          ))}
        </div>
    </div>
  )
}

function Notes({ active }: { active: boolean }) {
  const notes = useLiveQuery(async () => (await db.notes.toArray()).filter(n => !n.deleted_at).sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')))
  const [id, setId] = useState<string | null>(null)
  const note = notes?.find(n => n.id === id)
  const add = async () => setId(await create('notes', { title: '', body_md: '' }))
  useAddAction(active, 'New note', () => void add())
  return (
    <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
      <div className={cx('space-y-3', note && 'max-md:hidden')}>
        <Button kind="primary" className="w-full" onClick={() => void add()}>+ New note</Button>
        {!notes?.length && <p className="text-sm text-dim">No notes yet.</p>}
        {!!notes?.length && <Card><ul className="divide-y divide-line">{notes.map(n => (
          <li key={n.id}><button type="button" onClick={() => setId(n.id)} aria-current={n.id === id} className={cx('block min-h-14 w-full px-4 py-2 text-left', n.id === id && 'bg-soft')}>
            <span className="block truncate text-sm font-medium">{n.title || 'Untitled'}</span>
            <span className="block truncate text-xs text-dim">{n.created_at && fmtDay(n.created_at.slice(0, 10))} · {n.body_md.slice(0, 80) || 'Empty'}</span>
          </button></li>
        ))}</ul></Card>}
      </div>
      {note && <NoteEditor key={note.id} note={note} onClose={() => setId(null)} />}
    </div>
  )
}
function NoteEditor({ note, onClose }: { note: Note; onClose: () => void }) {
  const [f, set] = useState({ title: note.title ?? '', body_md: note.body_md })
  const latest = useRef(f), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const save = () => {
    clearTimeout(timer.current)
    if (dirty.current) void update('notes', note.id, latest.current)
    dirty.current = false
  }
  const change = (p: Partial<typeof f>) => {
    latest.current = { ...latest.current, ...p }
    dirty.current = true
    set(latest.current)
    clearTimeout(timer.current)
    timer.current = setTimeout(save, 600)
  }
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const flush = () => saveRef.current()
    document.addEventListener('visibilitychange', flush)
    return () => { document.removeEventListener('visibilitychange', flush); flush() }
  }, [])
  return (
    <Card className="p-4">
      <div className="mb-2 flex justify-between"><Button kind="ghost" className="-ml-3" onClick={onClose}>‹ Close</Button>
        <Button kind="ghost" className="-mr-3" onClick={async () => { dirty.current = false; await remove('notes', note.id); onClose(); showToast({ text: 'Note deleted', undo: () => void restore('notes', note.id) }) }}>Delete</Button></div>
      <input aria-label="Title" className="w-full bg-transparent text-lg font-bold outline-none placeholder:text-dim/70" placeholder="Title" maxLength={200} value={f.title} onChange={e => change({ title: e.target.value })} />
      <textarea aria-label="Note" className="mt-2 min-h-[50dvh] w-full resize-none bg-transparent text-base outline-none placeholder:text-dim/70" placeholder="Write…" value={f.body_md} onChange={e => change({ body_md: e.target.value })} />
      <p className="num text-xs text-dim">{f.body_md.split(/\s+/).filter(Boolean).length} words · saved automatically</p>
    </Card>
  )
}
