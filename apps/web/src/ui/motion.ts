'use client'
import { useLayoutEffect, useRef, type RefObject } from 'react'

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const curve = (name: '--ease' | '--boing') => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'ease'
const run = (el: Element, frames: Keyframe[], name: '--ease' | '--boing') => {
  if (!still()) el.animate(frames, { duration: name === '--boing' ? 450 : 200, easing: curve(name) })
}
/** The tick of a finished task. */
export const boing = (el: Element) => run(el, [{ transform: 'scale(.2)' }, { transform: 'scale(1)' }], '--boing')

/** Grows or shrinks a box smoothly when `key` changes. */
export function useGrow(ref: RefObject<HTMLElement | null>, key: unknown) {
  // The height as last drawn. It has to be remembered beforehand: by the time an effect runs, the box has already changed.
  const was = useRef({ key, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const from = was.current
    if (from.key !== key) {
      el.getAnimations().forEach(a => a.cancel())
      const height = el.offsetHeight
      if (from.height && from.height !== height) run(el, [{ height: `${from.height}px`, overflow: 'hidden' }, { height: `${height}px`, overflow: 'hidden' }], '--ease')
      was.current = { key, height }
    } else if (!el.getAnimations().length) was.current.height = el.offsetHeight
  })
}

/**
 * Rows marked data-flip slide from where they were to where they are now, measured inside
 * their nearest data-flip-root. A new row fades in; one just ticked off (in `bouncing`) drops with a bounce.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, bouncing: ReadonlySet<string>) {
  const at = useRef(new Map<string, { x: number; y: number }>())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const seen = new Map<string, { x: number; y: number }>()
    for (const el of root.querySelectorAll<HTMLElement>('[data-flip]')) {
      const base = (el.closest('[data-flip-root]') ?? root).getBoundingClientRect(), r = el.getBoundingClientRect()
      if (!r.width) continue // hidden
      // Scrolling inside the root is not movement.
      const scrolled = (el.closest('[data-flip-root]') ?? root).scrollTop
      // Where the row belongs, not where a move still running has it on screen. Mixing the two makes it jump.
      const mid = new DOMMatrixReadOnly(getComputedStyle(el).transform)
      const key = el.dataset.flip!, now = { x: r.left - base.left - mid.m41, y: r.top - base.top + scrolled - mid.m42 }, old = at.current.get(key)
      seen.set(key, now)
      if (!old && at.current.size) run(el, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], '--ease')
      else if (old && (Math.abs(old.x - now.x) > 1 || Math.abs(old.y - now.y) > 1)) {
        // A row already on its way carries on from where it is.
        el.getAnimations().forEach(a => a.cancel())
        run(el, [{ transform: `translate(${old.x - now.x + mid.m41}px, ${old.y - now.y + mid.m42}px)` }, { transform: 'none' }], bouncing.has(key) ? '--boing' : '--ease')
      }
    }
    at.current = seen
  })
}
