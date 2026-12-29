import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react"

export function ConfirmationDialog(props: ComponentPropsWithoutRef<"dialog">) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
    return () => dialog.close?.()
  }, [])
  return <dialog {...props} ref={ref} />
}
