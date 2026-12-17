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
    <div className="sessions mb-2 min-h-0 [scrollbar-width:thin] overflow-auto [@media(max-height:350px)]:max-h-[180px] [@media(max-height:350px)]:shrink-0 [@media(max-width:220px)]:max-h-[180px] [@media(max-width:220px)]:shrink-0">
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-xs text-[#62646d] dark:text-[#b3b5bf] [&_tbody_tr+tr_td]:border-t [&_tbody_tr+tr_td]:border-[#1518291a] dark:[&_tbody_tr+tr_td]:border-[#ffffff1a] [&_td]:py-[9px] [&_td]:text-left [&_td]:[overflow-wrap:anywhere] [&_td_b]:font-[550] [&_td_small]:mt-[3px] [&_td_small]:block [&_td_small]:overflow-hidden [&_td_small]:text-[11px] [&_td_small]:text-ellipsis [&_td_small]:whitespace-nowrap [&_td:first-child]:pr-2 [&_td:last-child]:text-right [&_td:last-child]:font-mono [&_td:last-child]:text-xs [&_th]:sticky [&_th]:top-0 [&_th]:bg-[#f5f6f8] [&_th]:text-left [&_th]:text-[11px] [&_th]:font-normal dark:[&_th]:bg-[#202127] [&_th:first-child]:w-[45%] [&_th:last-child]:w-[30%]"
        aria-label="Sessions"
      >
        <thead>
          <tr>
            {columns.map(([key, title]) => (
              <th
                key={key}
                className="[&[aria-sort]:not([aria-sort=none])_button]:font-[650]"
                aria-sort={
                  sort.key === key ? (sort.ascending ? "ascending" : "descending") : "none"
                }
              >
                <button
                  className="inline-flex w-full cursor-pointer items-center gap-[3px] rounded-[7px] bg-transparent p-1.5 px-0 py-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
              <tr className="session-row relative hover:bg-[#282b4010] dark:hover:bg-[#ffffff12]">
                <td>
                  <button
                    className="session-detail block w-full min-w-0 cursor-pointer rounded-[7px] bg-transparent p-0 text-left text-inherit transition-[background-color,transform] duration-[140ms] ease-out after:absolute after:inset-0 after:content-[''] hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12] [&_b]:flex [&_b]:max-w-full [&_b]:overflow-hidden [&_b]:text-ellipsis [&_b]:whitespace-nowrap"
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
                          <span className="name-prefix min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                            {row.name.trim().slice(0, -12)}
                          </span>
                          <span className="name-suffix shrink-0">{row.name.trim().slice(-12)}</span>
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
                  <span className="device block overflow-hidden text-ellipsis whitespace-nowrap">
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
                    <section
                      className="session-details rounded-lg border border-[#1518291a] p-2 text-left font-sans [overflow-wrap:anywhere] dark:border-[#ffffff1a] [&_button]:bg-[#282b4010] dark:[&_button]:bg-[#ffffff12] [&_output]:block [&_output]:text-[#62646d] dark:[&_output]:text-[#b3b5bf] [&_strong]:block"
                      aria-label="Session details"
                    >
                      <strong>{row.name.trim() || "Unnamed session"}</strong>
                      <p>{row.endpoint}</p>
                      <p>{row.hardware || "Unknown device"}</p>
                      <div className="detail-actions flex flex-wrap gap-1">
                        <button
                          className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
                          className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
                          className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
