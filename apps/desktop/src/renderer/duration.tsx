import { useSyncExternalStore } from "react"

let current = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!timer) {
    current = Date.now()
    timer = setInterval(() => {
      current = Date.now()
      listeners.forEach((notify) => notify())
    }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }
}
function snapshot() {
  return current
}

export function Duration({
  createdAt,
  endedAt,
  estimated,
  frozenAt,
  requireEnd = false,
}: {
  createdAt?: string | undefined
  endedAt?: string | undefined
  estimated?: boolean | undefined
  frozenAt?: number | undefined
  requireEnd?: boolean
}) {
  const now = useSyncExternalStore(subscribe, snapshot, snapshot)
  const end = endedAt ? Date.parse(endedAt) : Number.NaN
  if (requireEnd && !Number.isFinite(end)) return <span>Unknown</span>
  const current = Number.isFinite(end) ? end : (frozenAt ?? now)
  const start = createdAt ? Date.parse(createdAt) : NaN
  if (estimated || !Number.isFinite(start) || start > current) return <span>Unknown</span>
  const seconds = Math.floor((current - start) / 1000)
  const time = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":")
  return <span>{time}</span>
}
