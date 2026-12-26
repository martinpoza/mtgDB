import { useEffect, useRef, type ReactNode } from 'react'

/** A dialog that fills the window, for the museum, the galaxy and the wallpaper. */
export function FullView({ id, label, onClose, children }: {
  id: string
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    element.focus()
    return () => element.close()
  }, [])
  return (
    <dialog id={id} className="full-view" ref={dialog} tabIndex={-1} aria-label={label}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose() } }}>
      {children}
    </dialog>
  )
}
