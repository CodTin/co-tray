import { useEffect, useState } from "react"

export function Duration({
  createdAt,
  estimated,
  frozenAt,
}: {
  createdAt?: string | undefined
  estimated?: boolean | undefined
  frozenAt?: number | undefined
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const current = frozenAt ?? now
  const start = createdAt ? Date.parse(createdAt) : NaN
  if (!Number.isFinite(start) || start > current) return <span>Unknown</span>
  const seconds = Math.floor((current - start) / 1000)
  const time = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":")
  return (
    <span>
      {estimated ? "Estimated " : ""}
      {time}
    </span>
  )
}
