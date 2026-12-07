'use client'

import { Button as HeadlessButton } from '@headlessui/react'
import clsx from 'clsx'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { IconX } from '../../icons'
import { BadgeStatus } from '../badge-status/BadgeStatus'
import { Tooltip } from '../tooltip/Tooltip'

export type ToastType = 'success' | 'warning' | 'error'

export type ToastAction = {
  /** "Rückgängig" (undo the action just taken), "Erneut versuchen" (retry, Type Error) or "Anzeigen" (open the result). */
  label: string
  onClick: () => void
}

export type ToastProps = {
  /** Figma: Type. Success = completed. Warning = completed with a restriction, or action needed soon. Error = failed. */
  type?: ToastType
  /** Max. 3 sentences. Not in Figma yet (no text property). */
  message: string
  /** Figma: Show button. Only undo, retry or open the result. */
  action?: ToastAction
  /** Close button. */
  onClose: () => void
  /** Accessible name of the close button. */
  closeLabel?: string
  className?: string
}

const typeClasses: Record<ToastType, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-danger',
}

// Both buttons sit on a bold fill, which Button and IconButton do not cover yet
// TODO: Text button missing from the design system
// TODO: Icon button / Solid Type=Inverse missing from IconButton (close button follows it: no fill, fg/inverse, overlay/hover-on-bold)
const onBoldButton =
  'relative inline-flex h-control-height-md shrink-0 cursor-pointer items-center justify-center rounded-lg text-fg-inverse ' +
  'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand ' +
  'after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:bg-overlay-hover-on-bold after:opacity-0 data-hover:after:opacity-100'

/**
 * Short, non-blocking feedback on an action the user just triggered or on a system event. Show it with `useToast()`.
 * Must stay until the problem is solved → Alert / Box. User has to confirm or decide → Status modal.
 * Error of a single field → error text of the Input field. Hint inside another component → Alert / Text.
 */
export function Toast({ type = 'success', message, action, onClose, closeLabel = 'Schließen', className }: ToastProps) {
  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={clsx(
        'flex w-full items-center gap-gap-group rounded-lg px-inset py-row-padding-y text-fg-inverse shadow-md',
        typeClasses[type],
        className,
      )}
    >
      <BadgeStatus state={type} size="s" decorative />
      <p className="min-w-0 flex-1 typo-body-md">{message}</p>
      {action && (
        <HeadlessButton
          onClick={() => {
            action.onClick()
            onClose()
          }}
          className={clsx(onBoldButton, 'border border-fg-inverse px-control-padding-x-md typo-control-button-md')}
        >
          {action.label}
        </HeadlessButton>
      )}
      <Tooltip content={closeLabel}>
        <HeadlessButton onClick={onClose} aria-label={closeLabel} className={clsx(onBoldButton, 'w-control-height-md')}>
          <IconX aria-hidden="true" className="size-icon-size-md" />
        </HeadlessButton>
      </Tooltip>
    </div>
  )
}

// ---------- stack ----------

export type ToastOptions = Omit<ToastProps, 'onClose' | 'className'>

type ToastEntry = ToastOptions & { id: number }

const AUTO_DISMISS_MS = 5000

const ToastContext = createContext<((toast: ToastOptions) => void) | null>(null)

/** Shows a Toast, e.g. `const showToast = useToast(); showToast({ type: 'success', message: 'Gebäude gespeichert' })`. */
export function useToast() {
  const show = useContext(ToastContext)
  if (!show) throw new Error('useToast must be used inside <ToastProvider>')
  return show
}

export type ToastProviderProps = {
  children: ReactNode
  /** Accessible name of the close buttons. */
  closeLabel?: string
}

/**
 * Renders the Toast stack once at the app root: top right on Mittel and Breit, top in full width on Schmal.
 * Newest on top. Success and Warning dismiss after 5 s (paused while hovered or focused); Error stays until closed.
 */
export function ToastProvider({ children, closeLabel }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastEntry[]>([])
  const nextId = useRef(0)

  const show = useCallback((toast: ToastOptions) => {
    const id = nextId.current++
    setToasts((current) => [{ ...toast, id }, ...current])
  }, [])
  const close = useCallback((id: number) => setToasts((current) => current.filter((t) => t.id !== id)), [])

  const value = useMemo(() => show, [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* TODO: z-50 until the z-index layer tokens exist; above Modal (z-40) since Toasts report on actions taken there */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-stretch gap-gap-tight p-layout-margin md:items-end">
        {toasts.map((t) => (
          <StackedToast key={t.id} toast={t} onClose={() => close(t.id)} closeLabel={closeLabel} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}

function StackedToast({ toast, onClose, closeLabel }: { toast: ToastEntry; onClose: () => void; closeLabel?: string }) {
  const { id: _id, type = 'success', ...props } = toast
  const [paused, setPaused] = useState(false)
  const remaining = useRef(AUTO_DISMISS_MS)

  useEffect(() => {
    if (type === 'error' || paused) return
    const start = Date.now()
    const timer = setTimeout(onClose, remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current -= Date.now() - start
    }
  }, [type, paused, onClose])

  return (
    <div
      className="pointer-events-auto w-full md:w-overlay-toast-width"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false)
      }}
    >
      <Toast {...props} type={type} onClose={onClose} closeLabel={closeLabel} />
    </div>
  )
}
