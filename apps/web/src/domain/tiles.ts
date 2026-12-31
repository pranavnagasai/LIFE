/** Group tiles that lock into a grid, like apps on a home screen. Sizes are in grid cells. */
export type Box = { x: number; y: number; w: number; h: number }
export type Placed = Box & { id: string }
/** What is remembered per group. `h: null` means the height follows the number of tasks. */
export type Saved = Record<string, { x: number; y: number; w: number; h: number | null }>

// One step down is one task row (UNIT + GAP = ROW), so a tile ends just below its last task.
export const UNIT = 36, GAP = 8, ROW = 44, HEAD = 62, MIN_H = 3, MAX_H = 16
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
/** A group grows to show this many tasks. Beyond that it scrolls, unless you make it taller. */
export const SHOWN = 5
/** Task columns that fit side by side in a tile this many pixels wide. */
export const columnsIn = (width: number) => Math.max(1, Math.floor(width / 240))
export const heightFor = (rows: number, across: number) => clamp(Math.ceil((HEAD + Math.ceil(rows / across) * ROW + GAP) / (UNIT + GAP)), MIN_H, MAX_H)
/** How many task rows fit in a tile `h` cells tall. */
export const rowsFit = (h: number) => Math.max(1, Math.floor((h * (UNIT + GAP) - GAP - HEAD) / ROW))

const hit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Everything floats up as far as it can. The tile being moved keeps its place; the others make room. */
export function settle(boxes: readonly Placed[], held?: string): Placed[] {
  const done: Placed[] = boxes.filter(b => b.id === held).map(b => ({ ...b }))
  for (const b of boxes.filter(b => b.id !== held).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const at = { ...b, y: 0 }
    while (done.some(o => hit(at, o))) at.y++
    done.push(at)
  }
  return boxes.map(b => done.find(d => d.id === b.id)!)
}

/** Remembered places first; new groups go into the highest free spot. */
export function arrange(groups: readonly { id: string; rows: number }[], saved: Saved, cols: number, across: (w: number) => number = w => (cols > 2 ? w : 1)): Placed[] {
  const placed: Placed[] = [], fresh: { id: string; rows: number }[] = []
  for (const g of groups) {
    const s = saved[g.id]
    if (!s) { fresh.push(g); continue }
    const w = clamp(s.w, 1, cols)
    placed.push({ id: g.id, x: clamp(s.x, 0, cols - w), y: s.y, w, h: s.h ?? heightFor(g.rows, across(w)) })
  }
  for (const [n, g] of fresh.entries()) {
    // A lone group, and Main on a phone, take the full width.
    const w = groups.length === 1 || (cols === 2 && g.id === groups[0]!.id) ? cols : 1
    const h = heightFor(g.rows, across(w))
    let best: Box = { x: 0, y: Infinity, w, h }
    for (let x = 0; x <= cols - w; x++) {
      const at = { x, y: 0, w, h }
      while (placed.some(o => hit(at, o))) at.y++
      if (at.y < best.y) best = at
    }
    placed.push({ id: fresh[n]!.id, ...best })
  }
  const done = settle(placed)
  return groups.map(g => done.find(b => b.id === g.id)!)
}
