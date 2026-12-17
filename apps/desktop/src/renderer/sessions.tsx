import { useState } from "react"

import type { Session } from "../rpc"
import { Duration } from "./duration"

const columns = [
  ["name", "Name"],
  ["hardware", "Device"],
  ["createdAt", "Uptime"],
] as const
type Column = (typeof columns)[number][0]

export function Sessions({
  rows,
  frozenAt,
  updatedAt,
}: {
  updatedAt: number | null
  rows: Session[]
  frozenAt: number | null
}) {
  const [sort, setSort] = useState<{ key: Column; ascending: boolean }>({
    key: "createdAt",
    ascending: false,
  })
  const [selected, setSelected] = useState<string | null>(null)
  const now = updatedAt ?? Number.MAX_SAFE_INTEGER
  const sorted = [...rows].sort((a, b) => {
    const { key, ascending } = sort
    const direction = ascending ? 1 : -1
    if (key !== "createdAt") return direction * a[key].localeCompare(b[key])
    const left = Date.parse(a.createdAt ?? "")
    const right = Date.parse(b.createdAt ?? "")
    const leftKnown = left <= now
    const rightKnown = right <= now
    if (!leftKnown || !rightKnown) return Number(rightKnown) - Number(leftKnown)
    return direction * (right - left)
  })
  return (
    <div className="sessions">
      <table aria-label="Sessions">
        <thead>
          <tr>
            {columns.map(([key, title]) => (
              <th
                key={key}
                aria-sort={
                  sort.key === key ? (sort.ascending ? "ascending" : "descending") : "none"
                }
              >
                <button
                  onClick={() => setSort({ key, ascending: key !== sort.key || !sort.ascending })}
                >
                  {title}
                  {sort.key === key && <span aria-hidden="true">{sort.ascending ? "↑" : "↓"}</span>}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.endpoint}>
              <td>
                <button
                  className="session-detail"
                  onClick={() => setSelected(selected === row.endpoint ? null : row.endpoint)}
                  aria-expanded={selected === row.endpoint}
                  aria-label={`Details for ${row.name.trim() || "Unnamed session"}, ${row.endpoint}`}
                >
                  <b title={row.name}>{row.name.trim() || "Unnamed session"}</b>
                </button>
                <small title={row.endpoint}>
                  {row.endpoint.length > 16
                    ? row.endpoint.slice(0, 3) + "…" + row.endpoint.slice(-12)
                    : row.endpoint}
                </small>
              </td>
              <td title={row.hardware}>
                <span className="device">{row.hardware || "—"}</span>
              </td>
              <td>
                <Duration
                  createdAt={row.createdAt}
                  estimated={row.estimated}
                  frozenAt={frozenAt ?? undefined}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected &&
        (() => {
          const row = rows.find((item) => item.endpoint === selected)
          return (
            row && (
              <section className="session-details" aria-label="Session details">
                <strong>{row.name.trim() || "Unnamed session"}</strong>
                <p>{row.endpoint}</p>
                <p>{row.hardware || "Unknown device"}</p>
                <button onClick={() => setSelected(null)}>Close</button>
              </section>
            )
          )
        })()}
    </div>
  )
}
