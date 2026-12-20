import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react"

import type { HardwareDistribution, RuntimeSpec, Session, SessionStatus } from "../rpc"
import {
  hardwareDistribution as buildHardwareDistribution,
  sessionHardwareType,
} from "../session-hardware"
import { Duration } from "./duration"

export { sessionHardwareType } from "../session-hardware"

export type SessionTableRow = Session & {
  firstObservedAt?: string
  lastObservedAt?: string
  endedAt?: string
}

export type SessionFilters = {
  query: string
  type: string
  model: string
  startDate: string
  endDate: string
}

export const emptyFilters: SessionFilters = {
  query: "",
  type: "",
  model: "",
  startDate: "",
  endDate: "",
}

function observationTimestamp(row: SessionTableRow) {
  const values = [row.firstObservedAt, row.lastObservedAt, row.createdAt]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter(Number.isFinite)
  return values.length ? { first: Math.min(...values), last: Math.max(...values) } : null
}

export function uniqueSessionRows(rows: SessionTableRow[]) {
  const byEndpoint = new Map<string, SessionTableRow>()
  for (const row of rows) {
    const previous = byEndpoint.get(row.endpoint)
    if (!previous) {
      byEndpoint.set(row.endpoint, row)
      continue
    }
    const previousLast = observationTimestamp(previous)?.last ?? Number.NEGATIVE_INFINITY
    const currentLast = observationTimestamp(row)?.last ?? Number.NEGATIVE_INFINITY
    if (currentLast >= previousLast) byEndpoint.set(row.endpoint, row)
  }
  return [...byEndpoint.values()]
}

export function filterSessionRows(rows: SessionTableRow[], filters: SessionFilters) {
  const query = filters.query.trim().toLocaleLowerCase()
  const start = filters.startDate ? Date.parse(`${filters.startDate}T00:00:00.000Z`) : undefined
  const end = filters.endDate
    ? Date.parse(`${filters.endDate}T00:00:00.000Z`) + 24 * 60 * 60 * 1000
    : undefined
  return uniqueSessionRows(rows).filter((row) => {
    if (query && !row.name.toLocaleLowerCase().includes(query)) return false
    if (filters.type && sessionHardwareType(row.hardware) !== filters.type) return false
    if (filters.model && row.hardware !== filters.model) return false
    if (start === undefined && end === undefined) return true
    const range = observationTimestamp(row)
    if (!range) return false
    return (start === undefined || range.last >= start) && (end === undefined || range.first < end)
  })
}

export function hardwareDistribution(rows: SessionTableRow[]) {
  return buildHardwareDistribution(uniqueSessionRows(rows))
}

const activeColumns = [
  ["name", "Name"],
  ["hardware", "Device"],
  ["runtimeSpec", "Memory/spec"],
  ["firstObservedAt", "First seen"],
  ["lastObservedAt", "Last seen"],
  ["createdAt", "Duration"],
] as const
const historyColumns = [
  ["name", "Name"],
  ["hardware", "Device"],
  ["runtimeSpec", "Memory/spec"],
  ["firstObservedAt", "First seen"],
  ["lastObservedAt", "Last seen"],
  ["createdAt", "Duration"],
  ["status", "Status"],
] as const
type Column = (typeof activeColumns)[number][0] | (typeof historyColumns)[number][0]

function sessionScope(filters: SessionFilters) {
  if (!filters.startDate && !filters.endDate) return "all recorded observations"
  if (filters.startDate && filters.endDate) return `${filters.startDate} to ${filters.endDate}`
  if (filters.startDate) return `from ${filters.startDate}`
  return `through ${filters.endDate}`
}

function HardwareDistribution({
  rows,
  filters,
  source,
}: {
  rows: SessionTableRow[]
  filters: SessionFilters
  source?: HardwareDistribution
}) {
  const sourceRows = source?.endpoints?.length
    ? source.endpoints.filter((row) => rows.some((item) => item.endpoint === row.endpoint))
    : undefined
  const distribution = source
    ? sourceRows
      ? buildHardwareDistribution(sourceRows)
      : source
    : hardwareDistribution(rows)
  return (
    <section
      className="mb-4 rounded-lg bg-[#ffffff80] p-3 dark:bg-[#ffffff0d]"
      aria-label="Hardware distribution"
    >
      <h2 className="font-semibold">Hardware distribution</h2>
      <p className="mt-1 text-xs text-[#62646d] dark:text-[#b3b5bf]">
        {distribution.totalEndpoints} distinct endpoint
        {distribution.totalEndpoints === 1 ? "" : "s"} in {sessionScope(filters)}. Utilization is
        not estimated.
      </p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {Object.entries(distribution.byType).map(([type, count]) => (
          <span key={type}>
            {type}: {count}
          </span>
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {Object.entries(distribution.byModel).map(([model, count]) => (
          <span key={model}>
            {model}: {count}
          </span>
        ))}
      </div>
    </section>
  )
}

export function SessionBrowser({
  rows,
  frozenAt = null,
  updatedAt = null,
  view = "active",
  hardwareDistribution: sourceDistribution,
  filters: controlledFilters,
  onFiltersChange,
}: {
  rows: SessionTableRow[]
  updatedAt?: number | null
  frozenAt?: number | null
  view?: "active" | "history"
  hardwareDistribution?: HardwareDistribution
  filters?: SessionFilters
  onFiltersChange?: (filters: SessionFilters) => void
}) {
  const [localFilters, setLocalFilters] = useState<SessionFilters>(emptyFilters)
  const filters = controlledFilters ?? localFilters
  const setFilters = (next: SessionFilters) => {
    if (onFiltersChange) onFiltersChange(next)
    else setLocalFilters(next)
  }
  const filtered = filterSessionRows(rows, filters)
  const models = [
    ...new Set(
      uniqueSessionRows(rows)
        .map((row) => row.hardware)
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b))
  const update = <K extends keyof SessionFilters>(key: K, value: SessionFilters[K]) =>
    setFilters({ ...filters, [key]: value })
  const history = view === "history"
  return (
    <div className="session-browser">
      <div className="mb-4 flex flex-wrap items-end gap-2" aria-label="Session filters">
        <label className="min-w-45 text-sm">
          Search sessions
          <input
            type="search"
            value={filters.query}
            data-dashboard-search
            aria-label="Search sessions"
            onChange={(event) => update("query", event.target.value)}
            className="mt-1 block w-full rounded border border-[#15182933] bg-transparent p-1.5 dark:border-[#ffffff33]"
          />
        </label>
        <label className="text-sm">
          Type
          <select
            value={filters.type}
            aria-label="Type"
            onChange={(event) => update("type", event.target.value)}
            className="mt-1 block rounded border border-[#15182933] bg-transparent p-1.5 dark:border-[#ffffff33]"
          >
            <option value="">All types</option>
            <option value="CPU">CPU</option>
            <option value="GPU">GPU</option>
            <option value="TPU">TPU</option>
            <option value="Unknown">Unknown</option>
          </select>
        </label>
        <label className="text-sm">
          Model
          <select
            value={filters.model}
            aria-label="Model"
            onChange={(event) => update("model", event.target.value)}
            className="mt-1 block max-w-45 rounded border border-[#15182933] bg-transparent p-1.5 dark:border-[#ffffff33]"
          >
            <option value="">All models</option>
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          From date
          <input
            type="date"
            value={filters.startDate}
            aria-label="From date"
            onChange={(event) => update("startDate", event.target.value)}
            className="mt-1 block rounded border border-[#15182933] bg-transparent p-1.5 dark:border-[#ffffff33]"
          />
        </label>
        <label className="text-sm">
          To date
          <input
            type="date"
            value={filters.endDate}
            aria-label="To date"
            onChange={(event) => update("endDate", event.target.value)}
            className="mt-1 block rounded border border-[#15182933] bg-transparent p-1.5 dark:border-[#ffffff33]"
          />
        </label>
        <button
          type="button"
          aria-label="Reset filters"
          onClick={() => setFilters(emptyFilters)}
          className="rounded p-1.5 text-sm hover:bg-[#282b4010] dark:hover:bg-[#ffffff12]"
        >
          Reset filters
        </button>
      </div>
      {history && (
        <HardwareDistribution
          rows={filtered}
          filters={filters}
          {...(sourceDistribution ? { source: sourceDistribution } : {})}
        />
      )}
      {filtered.length ? (
        <Sessions
          rows={filtered}
          view={view}
          updatedAt={updatedAt}
          frozenAt={frozenAt}
          hideFilters
        />
      ) : (
        <p>No sessions match these filters.</p>
      )}
    </div>
  )
}

function observedTime(value: string | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unknown"
  return new Date(value).toLocaleString()
}

function statusOf(row: SessionTableRow, history: boolean): SessionStatus {
  return row.status ?? (history ? "Last seen" : "Active")
}

function runtimeSpecText(value: RuntimeSpec | undefined) {
  if (!value) return "Unknown"
  return [value.variant, value.accelerator, value.shape].every(Boolean)
    ? `${value.variant} / ${value.accelerator} / ${value.shape}`
    : "Unknown"
}

function hardwareKind(value: string) {
  return sessionHardwareType(value)
}

export function Sessions({
  rows,
  frozenAt,
  updatedAt,
  view = "active",
  hideFilters = false,
}: {
  updatedAt: number | null
  rows: SessionTableRow[]
  frozenAt: number | null
  view?: "active" | "history"
  hideFilters?: boolean
}) {
  const history = view === "history"
  const columns = history ? historyColumns : activeColumns
  const [sort, setSort] = useState<{ key: Column; ascending: boolean }>({
    key: history ? "lastObservedAt" : "createdAt",
    ascending: false,
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [hardwareFilter, setHardwareFilter] = useState("all")
  const trigger = useRef<HTMLButtonElement>(null)
  const scrollContainer = useRef<HTMLDivElement>(null)
  const scrollBeforeClose = useRef<number | null>(null)
  const [copyStatus, setCopyStatus] = useState("")
  const closeDetails = () => {
    scrollBeforeClose.current = scrollContainer.current?.scrollTop ?? null
    setDetailsOpen(false)
    trigger.current?.focus()
  }
  useLayoutEffect(() => {
    if (scrollBeforeClose.current === null || !scrollContainer.current) return
    scrollContainer.current.scrollTop = scrollBeforeClose.current
    scrollBeforeClose.current = null
  }, [detailsOpen])
  useEffect(() => {
    if (!selected || !detailsOpen) return
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeDetails()
      }
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [selected, detailsOpen])
  const now = updatedAt ?? Number.MAX_SAFE_INTEGER
  const filtered = rows.filter((row) => {
    const needle = search.trim().toLocaleLowerCase()
    const matchesSearch =
      !needle ||
      [row.name, row.endpoint, row.hardware].some((value) =>
        value.toLocaleLowerCase().includes(needle),
      )
    return (
      matchesSearch && (hardwareFilter === "all" || hardwareKind(row.hardware) === hardwareFilter)
    )
  })
  const sorted = [...filtered].sort((a, b) => {
    const { key, ascending } = sort
    const direction = ascending ? 1 : -1
    if (key === "createdAt" || key === "firstObservedAt" || key === "lastObservedAt") {
      const leftValue = key === "createdAt" ? a.createdAt : a[key]
      const rightValue = key === "createdAt" ? b.createdAt : b[key]
      const left = Date.parse(leftValue ?? "")
      const right = Date.parse(rightValue ?? "")
      const leftKnown = Number.isFinite(left) && (key !== "createdAt" || left <= now)
      const rightKnown = Number.isFinite(right) && (key !== "createdAt" || right <= now)
      if (leftKnown !== rightKnown) return Number(rightKnown) - Number(leftKnown)
      if (!leftKnown || !rightKnown) return 0
      return direction * (right - left)
    }
    const value = (row: SessionTableRow) =>
      key === "status"
        ? statusOf(row, history)
        : key === "runtimeSpec"
          ? runtimeSpecText(row.runtimeSpec)
          : (row[key] ?? "")
    return direction * value(a).localeCompare(value(b))
  })
  return (
    <div
      ref={scrollContainer}
      className="sessions mb-2 min-h-0 scrollbar-thin overflow-auto [@media(max-height:350px)]:max-h-45 [@media(max-height:350px)]:shrink-0 [@media(max-width:220px)]:max-h-45 [@media(max-width:220px)]:shrink-0"
    >
      {!hideFilters && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <label className="flex min-w-36 flex-1 items-center gap-1.5">
            <span className="sr-only">Search sessions</span>
            <input
              type="search"
              aria-label="Search sessions"
              data-dashboard-search="sessions"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search sessions"
              className="min-w-0 flex-1 rounded border border-[#1518291a] bg-transparent px-2 py-1 dark:border-[#ffffff1a]"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="sr-only">Filter hardware</span>
            <select
              aria-label="Filter hardware"
              value={hardwareFilter}
              onChange={(event) => setHardwareFilter(event.target.value)}
              className="rounded border border-[#1518291a] bg-transparent px-2 py-1 dark:border-[#ffffff1a]"
            >
              <option value="all">All hardware</option>
              <option value="CPU">CPU</option>
              <option value="GPU">GPU</option>
              <option value="TPU">TPU</option>
            </select>
          </label>
          <button
            type="button"
            aria-label="Reset filters"
            onClick={() => {
              setSearch("")
              setHardwareFilter("all")
            }}
            className="rounded p-1.5 hover:bg-[#282b4010] dark:hover:bg-[#ffffff12]"
          >
            Reset filters
          </button>
        </div>
      )}
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-xs text-[#62646d] dark:text-[#b3b5bf] [&_tbody_tr+tr_td]:border-t [&_tbody_tr+tr_td]:border-[#1518291a] dark:[&_tbody_tr+tr_td]:border-[#ffffff1a] [&_td]:py-2.25 [&_td]:text-left [&_td]:wrap-anywhere [&_td_b]:font-[550] [&_td_small]:mt-0.75 [&_td_small]:block [&_td_small]:overflow-hidden [&_td_small]:text-[11px] [&_td_small]:text-ellipsis [&_td_small]:whitespace-nowrap [&_td:first-child]:pr-2 [&_td:last-child]:text-right [&_td:last-child]:font-mono [&_td:last-child]:text-xs [&_th]:sticky [&_th]:top-0 [&_th]:bg-[#f5f6f8] [&_th]:text-left [&_th]:text-[11px] [&_th]:font-normal dark:[&_th]:bg-[#202127] [&_th:first-child]:w-[30%] [&_th:last-child]:w-[18%]"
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
                  className="inline-flex w-full cursor-pointer items-center gap-0.75 rounded-[7px] bg-transparent p-1.5 px-0 py-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
          {sorted.map((row) => {
            const status = statusOf(row, history)
            const historyAt = row.lastObservedAt ? Date.parse(row.lastObservedAt) : Number.NaN
            const durationFrozenAt = history && Number.isFinite(historyAt) ? historyAt : frozenAt
            return (
              <Fragment key={row.endpoint}>
                <tr
                  className="session-row relative hover:bg-[#282b4010] dark:hover:bg-[#ffffff12]"
                  aria-selected={selected === row.endpoint ? "true" : "false"}
                >
                  <td>
                    <button
                      className="session-detail block w-full min-w-0 cursor-pointer rounded-[7px] bg-transparent p-0 text-left text-inherit transition-[background-color,transform] duration-140 ease-out after:absolute after:inset-0 after:content-[''] hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12] [&_b]:flex [&_b]:max-w-full [&_b]:overflow-hidden [&_b]:text-ellipsis [&_b]:whitespace-nowrap"
                      ref={selected === row.endpoint ? trigger : undefined}
                      onClick={() => {
                        setCopyStatus("")
                        if (selected === row.endpoint && detailsOpen) closeDetails()
                        else {
                          setSelected(row.endpoint)
                          setDetailsOpen(true)
                        }
                      }}
                      aria-expanded={selected === row.endpoint && detailsOpen}
                      aria-pressed={selected === row.endpoint}
                      aria-label={`Details for ${row.name.trim() || "Unnamed session"}, ${row.endpoint}`}
                    >
                      <b title={row.name}>
                        {row.name.trim().length > 20 ? (
                          <>
                            <span className="name-prefix min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                              {row.name.trim().slice(0, -12)}
                            </span>
                            <span className="name-suffix shrink-0">
                              {row.name.trim().slice(-12)}
                            </span>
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
                  <td>{runtimeSpecText(row.runtimeSpec)}</td>
                  {history ? (
                    <>
                      <td>{observedTime(row.firstObservedAt)}</td>
                      <td>{observedTime(row.lastObservedAt)}</td>
                      <td>
                        <Duration
                          createdAt={row.createdAt}
                          endedAt={row.endedAt}
                          estimated={row.estimated}
                          frozenAt={durationFrozenAt ?? undefined}
                          requireEnd
                        />
                      </td>
                      <td>{status}</td>
                    </>
                  ) : (
                    <>
                      <td>{observedTime(row.firstObservedAt)}</td>
                      <td>{observedTime(row.lastObservedAt)}</td>
                      <td>
                        <Duration
                          createdAt={row.createdAt}
                          estimated={row.estimated}
                          frozenAt={frozenAt ?? undefined}
                        />
                      </td>
                    </>
                  )}
                </tr>
                {selected === row.endpoint && detailsOpen && (
                  <tr>
                    <td colSpan={history ? 7 : 6}>
                      <section
                        className="session-details rounded-lg border border-[#1518291a] p-2 text-left font-sans wrap-anywhere dark:border-[#ffffff1a] [&_button]:bg-[#282b4010] dark:[&_button]:bg-[#ffffff12] [&_output]:block [&_output]:text-[#62646d] dark:[&_output]:text-[#b3b5bf] [&_strong]:block"
                        aria-label="Session details"
                      >
                        <strong>{row.name.trim() || "Unnamed session"}</strong>
                        <p>{row.endpoint}</p>
                        <p>{row.hardware || "Unknown device"}</p>
                        <p>Runtime ID: {row.runtimeId || "Unknown"}</p>
                        <p>Specs: {runtimeSpecText(row.runtimeSpec)}</p>
                        <p>Version: {row.runtimeVersion || "Unknown"}</p>
                        {history && (
                          <>
                            <p>First seen: {observedTime(row.firstObservedAt)}</p>
                            <p>Last seen: {observedTime(row.lastObservedAt)}</p>
                            <p>Status: {status}</p>
                          </>
                        )}
                        <div className="detail-actions flex flex-wrap gap-1">
                          <button
                            className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
                            className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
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
                            className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                            onClick={() => {
                              closeDetails()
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
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
