import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

export function AppDialog({ title, closeLabel, onClose, className, children }: {
  title: string; closeLabel: string; onClose: () => void; className: string; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
  }, [])
  return <dialog className={'mic-dialog ' + className} ref={dialog} onClose={onClose} aria-labelledby={titleId}>
    <div className="dialog-heading">
      <h2 id={titleId}>{title}</h2>
      <button type="button" aria-label={closeLabel} onClick={() => dialog.current?.close()}><span aria-hidden="true">×</span></button>
    </div>
    {children}
  </dialog>
}
