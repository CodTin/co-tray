import { Fragment, useEffect, useRef, useState } from "react"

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
  const trigger = useRef<HTMLButtonElement>(null)
  const [copyStatus, setCopyStatus] = useState("")
  useEffect(() => {
    if (!selected) return
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelected(null)
        trigger.current?.focus()
      }
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [selected])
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
            <Fragment key={row.endpoint}>
              <tr className="session-row">
                <td>
                  <button
                    className="session-detail"
                    ref={selected === row.endpoint ? trigger : undefined}
                    onClick={() => {
                      setCopyStatus("")
                      setSelected(selected === row.endpoint ? null : row.endpoint)
                    }}
                    aria-expanded={selected === row.endpoint}
                    aria-label={`Details for ${row.name.trim() || "Unnamed session"}, ${row.endpoint}`}
                  >
                    <b title={row.name}>
                      {row.name.trim().length > 20 ? (
                        <>
                          <span className="name-prefix">{row.name.trim().slice(0, -12)}</span>
                          <span className="name-suffix">{row.name.trim().slice(-12)}</span>
                        </>
                      ) : (
                        row.name.trim() || "Unnamed session"
                      )}
                    </b>
                  </button>
                  <small title={row.endpoint}>
                    {row.endpoint.length > 16
                      ? row.endpoint.slice(0, 3) + "…" + row.endpoint.slice(-12)
                      : row.endpoint}
                  </small>
                </td>
                <td title={row.hardware}>
                  <span className="device">
                    {row.hardware
                      .replace(/^NVIDIA\s+/i, "")
                      .replace(/-SXM\d*/i, " ")
                      .replace(/-/g, " ") || "—"}
                  </span>
                </td>
                <td>
                  <Duration
                    createdAt={row.createdAt}
                    estimated={row.estimated}
                    frozenAt={frozenAt ?? undefined}
                  />
                </td>
              </tr>
              {selected === row.endpoint && (
                <tr>
                  <td colSpan={3}>
                    <section className="session-details" aria-label="Session details">
                      <strong>{row.name.trim() || "Unnamed session"}</strong>
                      <p>{row.endpoint}</p>
                      <p>{row.hardware || "Unknown device"}</p>
                      <div className="detail-actions">
                        <button
                          onClick={() => {
                            void (
                              navigator.clipboard?.writeText(row.name) ?? Promise.reject()
                            ).then(
                              () => setCopyStatus("Name copied"),
                              () => setCopyStatus("Unable to copy"),
                            )
                          }}
                        >
                          Copy name
                        </button>
                        <button
                          onClick={() => {
                            void (
                              navigator.clipboard?.writeText(row.endpoint) ?? Promise.reject()
                            ).then(
                              () => setCopyStatus("ID copied"),
                              () => setCopyStatus("Unable to copy"),
                            )
                          }}
                        >
                          Copy ID
                        </button>
                        <button
                          onClick={() => {
                            setSelected(null)
                            trigger.current?.focus()
                          }}
                        >
                          Close
                        </button>
                      </div>
                      <output>{copyStatus}</output>
                    </section>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}
