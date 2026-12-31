'use client'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as Press } from 'react'
import type { TaskGroup } from '../../data/db'
import { create, remove, restore, update } from '../../data/repo'
import { fmtDay, fmtTime } from '../../domain/dates'
import { sortTasks, type Task } from '../../domain/tasks'
import { arrange, clamp, columnsIn, GAP, MAX_H, MIN_H, settle, SHOWN, UNIT, type Placed, type Saved } from '../../domain/tiles'
import { BookmarkIcon, EditIcon, ExpandIcon, PlusIcon, RepeatIcon, StarIcon } from '../../shell/icons'
import { Check, cx, showToast } from '../../ui/kit'
import { useFlip } from '../../ui/motion'
import { canTick } from './actions'

export type RowActions = {
  today: string
  /** The task just tapped on the calendar, shown where it lives. */
  lit?: string
  held: ReadonlySet<string>
  bouncing: ReadonlySet<string>
  tick: (t: Task, done: boolean) => void
  edit: (t: Task) => void
  star: (t: Task) => void
  keep: (t: Task) => void
}
type Group = { id: string; name: string; tasks: Task[] }

const SHADES = ['bg-ink text-inv', 'bg-ink/70 text-inv', 'bg-ink/30 text-ink', 'border border-ink/50 text-ink']
const Tag = ({ n, label, children, onClick }: { n: number; label?: string; children: React.ReactNode; onClick?: () => void }) => (
  <button type="button" aria-label={label} onClick={onClick} aria-disabled={!onClick || undefined} className={cx('flex min-h-8 min-w-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold', SHADES[n % SHADES.length])}>{children}</button>
)
const icon = 'grid size-9 shrink-0 place-items-center rounded-lg border border-ink/25 bg-ink/10 text-ink'

const wide = '(min-width: 768px)'
const useCols = () => useSyncExternalStore(f => {
  const m = matchMedia(wide)
  m.addEventListener('change', f)
  return () => m.removeEventListener('change', f)
}, () => (matchMedia(wide).matches ? 3 : 2), () => 3)

const stored = (cols: number): Saved => {
  try { return JSON.parse(localStorage.getItem(`tiles.${cols}`) ?? '{}') } catch { return {} }
}

export function TaskRow({ task: t, full, ...a }: RowActions & { task: Task; full?: boolean }) {
  const late = !t.repeat && !t.done && t.day && t.day < a.today
  const when = late ? fmtDay(t.day!) : t.time && fmtTime(t.time)
  // In a tile the pencil takes the time's place while pointed at, so the words keep their room.
  const aside = !full && 'group-focus-within/row:hidden group-hover/row:hidden'
  return (
    <li data-flip={t.key} className={cx('group/row flex min-h-11 min-w-0 items-center gap-1.5 transition-colors duration-200', a.lit === t.key && 'rounded-lg bg-ink/15 ring-1 ring-ink/60 ring-inset')}>
      <span className="ml-3 flex"><Check label={t.title} checked={t.done} disabled={!canTick(t)} onChange={done => a.tick(t, done)} /></span>
      {/* Tapping the words finishes it, the same as its box. Editing is the pencil. */}
      <button type="button" onClick={e => e.currentTarget.parentElement!.querySelector<HTMLButtonElement>('[role=checkbox]')!.click()} className={cx('min-h-11 min-w-0 flex-1 truncate text-left text-sm', t.done && 'text-dim line-through')}>{t.title}</button>
      {when && <span className={cx('num shrink-0 text-xs text-dim', aside)}>{when}</span>}
      {t.repeat && <span title={`Repeats ${t.repeat}`} className="flex shrink-0 items-center gap-1 text-xs text-dim"><RepeatIcon className="size-3.5" />{full && t.repeat}</span>}
      <button type="button" aria-label={`Edit ${t.title}`} title="Edit" onClick={() => a.edit(t)}
        className={cx('h-11 w-8 shrink-0 place-items-center text-dim hover:text-ink', full ? 'grid' : 'hidden group-focus-within/row:grid group-hover/row:grid')}><EditIcon /></button>
      {!t.group && <button type="button" aria-pressed={t.important} aria-label={`Important: ${t.title}`} title="Important" onClick={() => a.star(t)}
        className={cx('grid h-11 w-8 shrink-0 place-items-center', t.important ? 'text-ink' : 'text-dim/70')}><StarIcon filled={t.important} /></button>}
      {full && !t.repeat && <button type="button" aria-pressed={t.saved} aria-label={`Keep ${t.title}`} title="Keep: not erased once done" onClick={() => a.keep(t)}
        className={cx('grid h-11 w-8 shrink-0 place-items-center', t.saved ? 'text-ink' : 'text-dim/70')}><BookmarkIcon filled={t.saved} /></button>}
    </li>
  )
}

export function Board({ tasks, groups, arranging, onAdd, ...a }: RowActions & { tasks: Task[]; groups: TaskGroup[]; arranging: boolean; onAdd: (group: string | null) => void }) {
  const cols = useCols()
  const [zoom, setZoom] = useState<string | null>(null)
  const [saved, setSaved] = useState<Saved>(() => stored(cols))
  const [drag, setDrag] = useState<{ id: string; boxes: Placed[] } | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [selected, setSelected] = useState<string>('main')
  const board = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => setSaved(stored(cols)), [cols])
  useFlip(board, a.bouncing)
  // The board's width decides how many columns of tasks each tile has room for.
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = board.current
    if (!el) return
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth) }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [zoom, arranging])
  const columns = (w: number) => columnsIn((w * (width + GAP)) / cols - GAP)

  const all: Group[] = [{ id: 'main', name: 'Main', tasks: [] as Task[] }, ...groups.map(g => ({ id: g.id, name: g.name, tasks: [] as Task[] }))]
  for (const t of tasks) (all.find(g => g.id === t.group) ?? all[0]!).tasks.push(t)
  for (const g of all) g.tasks = sortTasks(g.tasks, a.held)
  const layout = arrange(all.map(g => ({ id: g.id, rows: clamp(g.tasks.length, 1, SHOWN) })), saved, cols, columns)
  const boxes = drag?.boxes ?? layout
  const opened = !arranging && all.find(g => g.id === zoom)
  const left = (g: Group) => g.tasks.filter(t => !t.done).length
  const target = (g: Group) => (g.id === 'main' ? null : g.id)

  // Brings the task asked for into view, opening its group if the tile is too small to show it.
  useEffect(() => {
    if (!a.lit) return
    const row = () => board.current?.querySelector(`[data-flip="${CSS.escape(a.lit!)}"]`)
    if (!row()) setZoom(all.find(g => g.tasks.some(t => t.key === a.lit))?.id ?? null)
    // After the page has finished scrolling to the top for the new tab.
    const t = setTimeout(() => row()?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)
    return () => clearTimeout(t)
  }, [a.lit])

  /** Remembers where everything is. Only a resized tile keeps a fixed height. */
  const lock = (next: Placed[], resized?: string) => {
    const out: Saved = {}
    for (const b of next) out[b.id] = { x: b.x, y: b.y, w: b.w, h: b.id === resized ? b.h : saved[b.id]?.h ?? null }
    localStorage.setItem(`tiles.${cols}`, JSON.stringify(out))
    setSaved(out)
  }
  const resize = (id: string, dw: number, dh: number) => {
    const next = layout.map(b => (b.id === id ? { ...b, w: clamp(b.w + dw, 1, cols), h: clamp(b.h + dh, MIN_H, MAX_H), x: Math.min(b.x, cols - clamp(b.w + dw, 1, cols)) } : b))
    lock(settle(next, id), id)
  }
  const move = (id: string, dx: number, dy: number) => {
    const next = layout.map(b => b.id === id ? { ...b, x: clamp(b.x + dx, 0, cols - b.w), y: Math.max(0, b.y + dy) } : b)
    lock(settle(next, id))
  }
  function press(e: Press, id: string, sizing: boolean) {
    const hit = e.target as HTMLElement
    // Start moves only from the title bar; its name is a button when browsing normally.
    if (!arranging || (e.pointerType === 'mouse' && e.button !== 0) || hit.closest('input') || (!sizing && !hit.closest('[data-grip]'))) return
    e.preventDefault()
    const pointerId = e.pointerId
    const col = (board.current!.clientWidth + GAP) / cols, row = UNIT + GAP
    const from = layout.find(b => b.id === id)!, x0 = e.clientX, y0 = e.clientY + window.scrollY
    let latest = layout
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const dx = ev.clientX - x0, dy = ev.clientY + window.scrollY - y0
      const next = sizing
        ? { ...from, w: clamp(Math.round(from.w + dx / col), 1, cols - from.x), h: clamp(Math.round(from.h + dy / row), MIN_H, MAX_H) }
        : { ...from, x: clamp(Math.round(from.x + dx / col), 0, cols - from.w), y: Math.max(0, Math.round(from.y + dy / row)) }
      latest = settle(layout.map(b => (b.id === id ? next : b)), id)
      setDrag({ id, boxes: latest })
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setDrag(null)
      if (latest !== layout) lock(settle(latest), sizing ? id : undefined)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  const drop = async (g: Group) => {
    await remove('task_groups', g.id)
    showToast({ text: `Deleted “${g.name}”. Its tasks are in Main.`, undo: () => void restore('task_groups', g.id) })
  }

  if (opened) {
    const n = all.indexOf(opened)
    return (
      <div ref={board} data-flip-root>
        <div className="mb-2 flex min-h-11 items-center gap-2">
          <button type="button" onClick={() => setZoom(null)} className="min-h-10 rounded-full border border-ink/30 bg-ink/10 px-3.5 text-sm">‹ All groups</button>
          <Tag n={n}>{opened.name}</Tag><span className="num text-xs text-dim">{left(opened)} left</span>
        </div>
        <ul className="grid grid-rows-2 rounded-2xl border border-line bg-card px-3 py-1 lg:grid-cols-2 lg:gap-x-6">
          {opened.tasks.map(t => <TaskRow key={t.key} task={t} full {...a} />)}
          {!opened.tasks.length && <li className="flex min-h-11 items-center text-sm text-dim">Nothing here yet.</li>}
        </ul>
      </div>
    )
  }

  const height = Math.max(...boxes.map(b => b.y + b.h)) * (UNIT + GAP) - GAP
  return (
    <>
      <div ref={board} className="relative transition-[height] duration-200" style={{ height }}>
        {all.map((g, n) => {
          const b = boxes.find(b => b.id === g.id)!
          const across = columns(b.w)
          const slim = cols === 2 && b.w === 1
          return (
              <section key={g.id} aria-label={g.name}
              className={cx('absolute flex flex-col overflow-hidden rounded-2xl border bg-card px-2 pt-1.5 pb-1', arranging ? 'border-dashed border-ink/60 select-none' : 'border-line',
                drag?.id === g.id ? 'z-10 bg-soft' : 'transition-all duration-200')}
              style={{ left: `calc(${b.x} * (100% + ${GAP}px) / ${cols})`, width: `calc(${b.w} * (100% + ${GAP}px) / ${cols} - ${GAP}px)`, top: b.y * (UNIT + GAP), height: b.h * (UNIT + GAP) - GAP }}>
              <div data-grip={arranging || undefined} onPointerDown={e => press(e, g.id, false)} style={arranging ? { touchAction: 'none' } : undefined} className={cx('flex h-11 shrink-0 items-center gap-1.5', arranging && 'cursor-grab touch-none')}>
                {naming === g.id ? (
                  <input autoFocus aria-label="Group name" defaultValue={g.name} maxLength={40} className="min-h-9 min-w-0 flex-1 rounded-lg border border-ink/50 bg-transparent px-2 text-sm outline-none"
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = g.name; e.currentTarget.blur() } }}
                    onBlur={e => { const v = e.target.value.trim(); setNaming(null); if (v && v !== g.name) void update('task_groups', g.id, { name: v }) }} />
                ) : (
                  <Tag n={n} label={slim && !arranging ? `Open ${g.name}` : undefined} onClick={arranging ? () => setSelected(g.id) : () => setZoom(g.id)}><span className="truncate">{g.name}</span>{slim && !arranging && <ExpandIcon className="size-3.5 shrink-0" />}</Tag>
                )}
                {!slim && !arranging && <span className="num text-xs whitespace-nowrap text-dim">{left(g)} left</span>}
                <span className="flex-1" />
                {arranging ? g.id !== 'main' && naming !== g.id && <>
                  <button type="button" onClick={() => setNaming(g.id)} className="min-h-9 rounded-lg border border-ink/25 bg-ink/10 px-2 text-xs">Rename</button>
                  <button type="button" aria-label={`Delete group ${g.name}`} onClick={() => void drop(g)} className={icon}>✕</button>
                </> : <>
                  {/* A half-width phone tile has no room for both: its name opens it. */}
                  {!slim && <button type="button" aria-label={`Open ${g.name}`} onClick={() => setZoom(g.id)} className={icon}><ExpandIcon /></button>}
                  <button type="button" aria-label={`Add a task to ${g.name}`} onClick={() => onAdd(target(g))} className={icon}><PlusIcon /></button>
                </>}
              </div>
              {/* A tile with more tasks than room scrolls inside itself. */}
              <ul data-flip-root className={cx('grid min-h-0 flex-1 content-start gap-x-4 overflow-y-auto [scrollbar-width:thin]', arranging && 'pointer-events-none opacity-60')} style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}>
                {g.tasks.map(t => <TaskRow key={t.key} task={t} {...a} />)}
                {!g.tasks.length && <li className="flex min-h-11 items-center px-1 text-xs text-dim">Nothing for today.</li>}
              </ul>
              {arranging && <button type="button" data-grip aria-label={`Resize ${g.name}. Arrow keys also work.`}
                onPointerDown={e => { e.stopPropagation(); press(e, g.id, true) }}
                onKeyDown={e => {
                  const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
                  if (d) { e.preventDefault(); resize(g.id, ...d) }
                }}
                style={{ touchAction: 'none' }} className="absolute right-0 bottom-0 z-10 grid size-14 cursor-nwse-resize touch-none place-items-end p-3"><i className="size-4 rounded-br-md border-r-[3px] border-b-[3px] border-ink" /></button>}
            </section>
          )
        })}
      </div>
      {arranging && <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={async () => setNaming(await create('task_groups', { name: `Group ${groups.length + 1}` }))} className="min-h-10 rounded-full border border-ink/30 bg-ink/10 px-3.5 text-sm">+ New group</button>
        <span className="w-full text-xs text-dim">Adjust {all.find(g => g.id === selected)?.name ?? 'group'} with buttons:</span>
        <div className="grid grid-cols-4 gap-1" aria-label="Move selected group">
          {([['←', -1, 0], ['↑', 0, -1], ['↓', 0, 1], ['→', 1, 0]] as const).map(([label, dx, dy]) => <button key={label} type="button" aria-label={`Move ${selected} ${label}`} onClick={() => move(selected, dx, dy)} className="min-h-11 min-w-11 rounded-lg border border-ink/25 bg-ink/10 text-lg">{label}</button>)}
        </div>
        <div className="flex flex-wrap gap-1" aria-label="Resize selected group">
          {([['Width −', -1, 0], ['Width +', 1, 0], ['Height −', 0, -1], ['Height +', 0, 1]] as const).map(([label, dw, dh]) => <button key={label} type="button" onClick={() => resize(selected, dw, dh)} className="min-h-11 rounded-lg border border-ink/25 bg-ink/10 px-2.5 text-sm">{label}</button>)}
        </div>
        <span className="text-xs text-dim">Tap a group name to select it. Drag and corner resize are also available.</span>
      </div>}
    </>
  )
}
