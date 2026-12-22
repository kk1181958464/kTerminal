import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { useStore, type MenuItem } from '../store'

/** Global context menu, confirm/prompt/choice modal and toasts. */
export function Overlays(): React.JSX.Element {
  return (
    <>
      <ContextMenu />
      <Modal />
      <Toasts />
    </>
  )
}

function ContextMenu(): React.JSX.Element | null {
  const menu = useStore((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [focusedIndex, setFocusedIndex] = useState(-1)

  const selectable = useMemo(() => {
    if (!menu) return []
    const out: { rawIndex: number; item: MenuItem }[] = []
    menu.items.forEach((entry, idx) => {
      if (entry !== 'sep' && !('header' in entry) && !entry.disabled) {
        out.push({ rawIndex: idx, item: entry })
      }
    })
    return out
  }, [menu])

  useLayoutEffect(() => {
    if (!menu || !ref.current) return
    const { offsetWidth: w, offsetHeight: h } = ref.current
    setPos({
      x: Math.max(8, Math.min(menu.x, window.innerWidth - w - 8)),
      y: Math.max(8, Math.min(menu.y, window.innerHeight - h - 8))
    })
    setFocusedIndex(-1)
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const close = (): void => useStore.setState({ menu: null })
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      } else if (e.key === 'ArrowDown' && selectable.length) {
        e.preventDefault()
        setFocusedIndex((cur) => {
          const i = selectable.findIndex((s) => s.rawIndex === cur)
          return selectable[(i + 1) % selectable.length].rawIndex
        })
      } else if (e.key === 'ArrowUp' && selectable.length) {
        e.preventDefault()
        setFocusedIndex((cur) => {
          const i = selectable.findIndex((s) => s.rawIndex === cur)
          return selectable[(i <= 0 ? selectable.length - 1 : i - 1)].rawIndex
        })
      } else if (e.key === 'Enter' && focusedIndex >= 0) {
        const hit = selectable.find((s) => s.rawIndex === focusedIndex)
        if (hit) {
          e.preventDefault()
          close()
          hit.item.onClick()
        }
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, selectable, focusedIndex])

  if (!menu) return null
  return (
    <div
      ref={ref}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-[60] max-h-[80vh] min-w-[200px] overflow-y-auto rounded-xl border border-line bg-card/90 p-1 shadow-[0_18px_48px_-12px_rgb(0_0_0/0.55),inset_0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl"
    >
      {menu.items.map((entry, i) => {
        if (entry === 'sep') return <div key={i} className="my-1 h-px bg-line" />
        if ('header' in entry) {
          return (
            <div
              key={i}
              className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-wider text-dim/75"
            >
              {entry.header}
            </div>
          )
        }
        const item = entry
        const isFocused = focusedIndex === i
        return (
          <div key={i} className="flex items-center gap-0.5">
            <button
              disabled={item.disabled}
              onMouseEnter={() => setFocusedIndex(i)}
              onClick={() => {
                useStore.setState({ menu: null })
                item.onClick()
              }}
              className={clsx(
                'flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition disabled:pointer-events-none disabled:opacity-40',
                item.danger
                  ? isFocused
                    ? 'bg-err/12 text-err'
                    : 'text-err hover:bg-err/10'
                  : isFocused
                    ? 'bg-fg/[0.08] text-fg'
                    : 'text-fg hover:bg-fg/[0.07]',
                item.active && 'bg-accent/14 text-accent'
              )}
            >
              {item.icon && <item.icon size={14} />}
              <span className="truncate">{item.label}</span>
              {item.hint && <span className="ml-auto pl-6 font-mono text-[11px] text-dim">{item.hint}</span>}
            </button>
            {item.secondary && (
              <button
                title={item.secondary.title}
                disabled={item.disabled}
                onClick={() => {
                  useStore.setState({ menu: null })
                  item.secondary!.onClick()
                }}
                className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-dim transition hover:bg-fg/[0.08] hover:text-accent"
              >
                <item.secondary.icon size={14} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Modal(): React.JSX.Element {
  const modal = useStore((s) => s.modal)
  const [value, setValue] = useState('')

  useEffect(() => {
    if (modal?.kind === 'prompt') setValue(modal.defaultValue ?? '')
  }, [modal])

  const finish = (ok: boolean): void => {
    if (!modal) return
    if (modal.kind === 'confirm') modal.resolve(ok)
    else if (modal.kind === 'prompt') modal.resolve(ok && value.trim() ? value.trim() : null)
    else modal.resolve(null)
    useStore.setState({ modal: null })
  }

  const pickChoice = (val: string | null): void => {
    if (modal?.kind !== 'choice') return
    modal.resolve(val)
    useStore.setState({ modal: null })
  }

  return (
    <AnimatePresence>
      {modal && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && finish(false)}
          className="fixed inset-0 z-[55] grid place-items-center bg-black/50 backdrop-blur-sm"
        >
          <motion.form
            initial={{ scale: 0.96, y: 8 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.96, y: 8 }}
            onSubmit={(e) => {
              e.preventDefault()
              if (modal.kind !== 'choice') finish(true)
            }}
            onKeyDown={(e) => e.key === 'Escape' && finish(false)}
            className="w-[420px] rounded-2xl border border-line bg-card/95 p-6 shadow-2xl backdrop-blur-xl"
          >
            <h3 className="text-[15px] font-medium">{modal.title}</h3>
            {(modal.kind === 'confirm' || modal.kind === 'choice') && modal.message && (
              <p className="mt-2 text-[13px] leading-relaxed break-all whitespace-pre-line text-dim">
                {modal.message}
              </p>
            )}
            {modal.kind === 'prompt' && (
              <input
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onFocus={(e) => {
                  // Select the name without its extension, like Explorer.
                  const dot = e.target.value.lastIndexOf('.')
                  e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length)
                }}
                placeholder={modal.placeholder}
                className="input mt-4"
              />
            )}
            {modal.kind === 'choice' ? (
              <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => pickChoice(null)} className="btn btn-ghost">
                  取消
                </button>
                {modal.options.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    autoFocus={opt.primary}
                    onClick={() => pickChoice(opt.value)}
                    className={clsx(
                      'btn',
                      opt.danger ? 'btn-danger' : opt.primary ? 'btn-primary' : 'btn-ghost'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-6 flex justify-end gap-2">
                <button type="button" onClick={() => finish(false)} className="btn btn-ghost">
                  取消
                </button>
                <button
                  type="submit"
                  autoFocus={modal.kind === 'confirm'}
                  className={clsx(
                    'btn',
                    modal.kind === 'confirm' && modal.danger ? 'btn-danger' : 'btn-primary'
                  )}
                >
                  {modal.okText ?? '确定'}
                </button>
              </div>
            )}
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const toastIcon = {
  error: <AlertCircle size={15} className="text-err" />,
  success: <CheckCircle2 size={15} className="text-ok" />,
  info: <Info size={15} className="text-accent" />
}

function Toasts(): React.JSX.Element {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="pointer-events-none fixed top-14 right-4 z-[70] flex flex-col items-end gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            className="flex max-w-[360px] items-center gap-2.5 rounded-xl border border-line bg-card/95 px-4 py-2.5 text-[12.5px] shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)] backdrop-blur-xl"
          >
            {toastIcon[t.kind]}
            <span className="break-all">{t.text}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
