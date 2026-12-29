import { useSyncExternalStore } from "react"

import { translateDashboard } from "./dashboard-i18n"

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

type DurationInput = {
  createdAt?: string | undefined
  endedAt?: string | undefined
  estimated?: boolean | undefined
  frozenAt?: number | undefined
  requireEnd?: boolean
}

export function durationSeconds(
  { createdAt, endedAt, estimated, frozenAt, requireEnd }: DurationInput,
  now: number,
) {
  const end = endedAt ? Date.parse(endedAt) : Number.NaN
  if ((requireEnd && !Number.isFinite(end)) || estimated) return Number.NaN
  const current = Number.isFinite(end) ? end : (frozenAt ?? now)
  const start = createdAt ? Date.parse(createdAt) : Number.NaN
  return start > current ? Number.NaN : Math.floor((current - start) / 1000)
}

export function Duration({ zh = false, ...input }: DurationInput & { zh?: boolean }) {
  const now = useSyncExternalStore(subscribe, snapshot, snapshot)
  const seconds = durationSeconds(input, now)
  if (!Number.isFinite(seconds)) return <span>{translateDashboard("unknown", zh)}</span>
  const time = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":")
  return <span>{time}</span>
}
