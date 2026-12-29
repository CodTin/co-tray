import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react"

import type { HardwareDistribution, RuntimeSpec, Session, SessionStatus } from "../rpc"
import {
  hardwareDistribution as buildHardwareDistribution,
  sessionHardwareType,
} from "../session-hardware"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { Duration, durationSeconds } from "./duration"

import "./sessions.css"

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

const columnTitles = {
  name: "sessionName",
  hardware: "device",
  runtimeSpec: "memorySpec",
  firstObservedAt: "firstSeen",
  lastObservedAt: "lastSeen",
  createdAt: "sessionDuration",
  status: "sessionStatus",
} as const satisfies Record<string, TranslationKey>

type Column = keyof typeof columnTitles
const summaryColumns: Column[] = ["name", "hardware", "createdAt"]
const activeColumns: Column[] = [
  "name",
  "hardware",
  "runtimeSpec",
  "firstObservedAt",
  "lastObservedAt",
  "createdAt",
]
const historyColumns: Column[] = [...activeColumns, "status"]
const statusLabels = {
  Active: "sessionActive",
  "Last seen": "sessionLastSeen",
  Ended: "sessionEnded",
} as const satisfies Record<SessionStatus, TranslationKey>

function sessionScope(filters: SessionFilters, zh: boolean) {
  if (zh) {
    if (filters.startDate && filters.endDate) return `${filters.startDate} 至 ${filters.endDate}`
    if (filters.startDate) return `${filters.startDate} 起`
    if (filters.endDate) return `截至 ${filters.endDate}`
    return "全部记录"
  }
  if (!filters.startDate && !filters.endDate) return "all recorded observations"
  if (filters.startDate && filters.endDate) return `${filters.startDate} to ${filters.endDate}`
  if (filters.startDate) return `from ${filters.startDate}`
  return `through ${filters.endDate}`
}

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <circle cx="6.8" cy="6.8" r="4.9" />
      <path d="m10.5 10.5 3.7 3.7" strokeLinecap="round" />
    </svg>
  )
}

function HardwareDistribution({
  rows,
  filters,
  source,
  zh,
}: {
  zh: boolean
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
  const title = translateDashboard("hardwareDistribution", zh)
  const count = distribution.totalEndpoints
  const scope = sessionScope(filters, zh)
  return (
    <section className="surface session-distribution" aria-label={title}>
      <h2>{title}</h2>
      <p>
        {zh
          ? `${scope}，共 ${count} 个不同的端点。未估算利用率。`
          : `${count} distinct endpoint${count === 1 ? "" : "s"} in ${scope}. Utilization is not estimated.`}
      </p>
      {[distribution.byType, distribution.byModel].map((group, index) => (
        <div key={index}>
          {Object.entries(group).map(([name, value]) => (
            <span key={name}>
              {name === "Unknown" ? translateDashboard("unknown", zh) : name}: <b>{value}</b>
            </span>
          ))}
        </div>
      ))}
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
  zh = false,
}: {
  zh?: boolean
  rows: SessionTableRow[]
  updatedAt?: number | null
  frozenAt?: number | null
  view?: "active" | "history"
  hardwareDistribution?: HardwareDistribution
  filters?: SessionFilters
  onFiltersChange?: (filters: SessionFilters) => void
}) {
  const t = (key: TranslationKey) => translateDashboard(key, zh)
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
      <fieldset className="session-filters" aria-label={t("sessionFilters")}>
        <label>
          {t("searchSessions")}
          <span className="session-search">
            <SearchIcon />
            <input
              type="search"
              aria-keyshortcuts="Meta+f"
              value={filters.query}
              data-dashboard-search
              onChange={(event) => update("query", event.target.value)}
            />
          </span>
        </label>
        <label>
          {t("hardwareType")}
          <select value={filters.type} onChange={(event) => update("type", event.target.value)}>
            <option value="">{t("allTypes")}</option>
            <option value="CPU">CPU</option>
            <option value="GPU">GPU</option>
            <option value="TPU">TPU</option>
            <option value="Unknown">{t("unknown")}</option>
          </select>
        </label>
        <label>
          {t("model")}
          <select
            value={filters.model}
            title={filters.model}
            onChange={(event) => update("model", event.target.value)}
          >
            <option value="">{t("allModels")}</option>
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("fromDate")}
          <input
            type="date"
            value={filters.startDate}
            onChange={(event) => update("startDate", event.target.value)}
          />
        </label>
        <label>
          {t("toDate")}
          <input
            type="date"
            value={filters.endDate}
            onChange={(event) => update("endDate", event.target.value)}
          />
        </label>
        <button type="button" onClick={() => setFilters(emptyFilters)}>
          {t("resetFilters")}
        </button>
      </fieldset>
      {history && (
        <HardwareDistribution
          zh={zh}
          rows={filtered}
          filters={filters}
          {...(sourceDistribution ? { source: sourceDistribution } : {})}
        />
      )}
      {filtered.length ? (
        <Sessions
          zh={zh}
          rows={filtered}
          view={view}
          updatedAt={updatedAt}
          frozenAt={frozenAt}
          hideFilters
        />
      ) : (
        <p className="session-empty surface">{t("noMatchingSessions")}</p>
      )}
    </div>
  )
}

function observedTime(value: string | undefined, zh: boolean) {
  if (!value || !Number.isFinite(Date.parse(value))) return translateDashboard("unknown", zh)
  return new Date(value).toLocaleString(zh ? "zh-CN" : "en")
}

function statusOf(row: SessionTableRow, history: boolean): SessionStatus {
  return row.status ?? (history ? "Last seen" : "Active")
}

function runtimeSpecText(value: RuntimeSpec | undefined, zh: boolean) {
  return value && [value.variant, value.accelerator, value.shape].every(Boolean)
    ? `${value.variant} / ${value.accelerator} / ${value.shape}`
    : translateDashboard("unknown", zh)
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
  zh = false,
}: {
  zh?: boolean
  updatedAt: number | null
  rows: SessionTableRow[]
  frozenAt: number | null
  view?: "active" | "history"
  hideFilters?: boolean
}) {
  const history = view === "history"
  const t = (key: TranslationKey) => translateDashboard(key, zh)
  const summary = !history && !hideFilters
  const columns = history ? historyColumns : summary ? summaryColumns : activeColumns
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
  const [copyStatus, setCopyStatus] = useState<TranslationKey | null>(null)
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
  const [openedAt] = useState(Date.now)
  const now = updatedAt ?? openedAt
  const specLabel = (spec?: RuntimeSpec) =>
    spec?.shape === "SHAPE_STANDARD"
      ? t("standard")
      : spec?.shape === "SHAPE_HIGHMEM"
        ? t("highMemory")
        : runtimeSpecText(spec, zh)
  const durationInput = (row: SessionTableRow) => ({
    createdAt: row.createdAt,
    endedAt: history ? row.endedAt : undefined,
    estimated: row.estimated,
    frozenAt: frozenAt ?? undefined,
    requireEnd: history,
  })
  const needle = search.trim().toLocaleLowerCase()
  const filtered = rows.filter((row) => {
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
      const time = (row: SessionTableRow) =>
        key === "createdAt" ? durationSeconds(durationInput(row), now) : Date.parse(row[key] ?? "")
      const left = time(a)
      const right = time(b)
      const leftKnown = Number.isFinite(left)
      const rightKnown = Number.isFinite(right)
      if (leftKnown !== rightKnown) return Number(rightKnown) - Number(leftKnown)
      if (!leftKnown || !rightKnown) return 0
      return direction * (left - right)
    }
    const value = (row: SessionTableRow) =>
      key === "status"
        ? t(statusLabels[statusOf(row, history)])
        : key === "runtimeSpec"
          ? specLabel(row.runtimeSpec)
          : (row[key] ?? "")
    return direction * value(a).localeCompare(value(b))
  })
  const copy = async (value: string, message: "nameCopied" | "idCopied") => {
    try {
      await navigator.clipboard.writeText(value)
      setCopyStatus(message)
    } catch {
      setCopyStatus("copyFailed")
    }
  }
  return (
    <div ref={scrollContainer} className={hideFilters ? "sessions surface" : "sessions"}>
      {!hideFilters && (
        <div className="session-tools">
          <label className="session-search">
            <SearchIcon />
            <input
              type="search"
              aria-keyshortcuts="Meta+f"
              aria-label={t("searchSessions")}
              data-dashboard-search="sessions"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("searchSessions")}
            />
          </label>
          <select
            aria-label={t("filterHardware")}
            value={hardwareFilter}
            onChange={(event) => setHardwareFilter(event.target.value)}
          >
            <option value="all">{t("allHardware")}</option>
            <option value="CPU">CPU</option>
            <option value="GPU">GPU</option>
            <option value="TPU">TPU</option>
          </select>
          <button
            type="button"
            aria-label={t("resetFilters")}
            title={t("resetFilters")}
            onClick={() => {
              setSearch("")
              setHardwareFilter("all")
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 2.5v4h4M3 6a5.5 5.5 0 1 1 .5 5.3" />
            </svg>
            <span>{t("resetFilters")}</span>
          </button>
        </div>
      )}
      {!sorted.length ? (
        <p className="session-empty">{t("noMatchingSessions")}</p>
      ) : (
        <table
          className={summary ? "session-table summary" : "session-table"}
          aria-label={t("sessions")}
        >
          <thead>
            <tr>
              {columns.map((key) => (
                <th
                  key={key}
                  scope="col"
                  data-column={key}
                  aria-sort={
                    sort.key === key ? (sort.ascending ? "ascending" : "descending") : undefined
                  }
                >
                  <button
                    onClick={() => setSort({ key, ascending: key !== sort.key || !sort.ascending })}
                  >
                    {t(columnTitles[key])}
                    {sort.key === key && (
                      <svg
                        aria-hidden="true"
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M6 1.5v9m-3.5-3.5L6 10.5 9.5 7" />
                      </svg>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const status = t(statusLabels[statusOf(row, history)])
              const name = row.name.trim() || t("unnamedSession")
              const expanded = selected === row.endpoint && detailsOpen
              return (
                <Fragment key={row.endpoint}>
                  <tr className="session-row" aria-selected={selected === row.endpoint}>
                    <td>
                      <button
                        className="session-detail"
                        title={`${name}\n${row.endpoint}\n${row.hardware}`}
                        ref={selected === row.endpoint ? trigger : undefined}
                        onClick={() => {
                          setCopyStatus(null)
                          if (expanded) closeDetails()
                          else {
                            setSelected(row.endpoint)
                            setDetailsOpen(true)
                          }
                        }}
                        aria-expanded={expanded}
                        aria-pressed={selected === row.endpoint}
                        aria-label={`${t("detailsFor")} ${name}, ${row.endpoint}`}
                      >
                        <b title={name} dir="auto">
                          {name.length > 20 ? (
                            <>
                              <span className="name-prefix">{name.slice(0, -12)}</span>
                              <span className="name-suffix">{name.slice(-12)}</span>
                            </>
                          ) : (
                            name
                          )}
                        </b>
                        <small title={row.endpoint}>
                          {row.endpoint.length > 14
                            ? row.endpoint.slice(0, 3) + "…" + row.endpoint.slice(-10)
                            : row.endpoint}
                        </small>
                      </button>
                    </td>
                    <td title={row.hardware}>
                      <span className="device">
                        {row.hardware
                          .replace(/^NVIDIA\s+/i, "")
                          .replace(/-SXM\d*/i, " ")
                          .replace(/-/g, " ") || "—"}
                      </span>
                    </td>
                    {!summary && (
                      <>
                        <td>{specLabel(row.runtimeSpec)}</td>
                        <td>{observedTime(row.firstObservedAt, zh)}</td>
                        <td>{observedTime(row.lastObservedAt, zh)}</td>
                      </>
                    )}
                    <td className="session-duration">
                      <Duration zh={zh} {...durationInput(row)} />
                    </td>
                    {history && <td>{status}</td>}
                  </tr>
                  {expanded && (
                    <tr>
                      <td className="session-details-cell" colSpan={columns.length}>
                        <section className="session-details" aria-label={t("sessionDetails")}>
                          <strong>{name}</strong>
                          <p>{row.endpoint}</p>
                          <p>{row.hardware || t("unknownDevice")}</p>
                          <p>
                            {t("runtimeId")}: {row.runtimeId || t("unknown")}
                          </p>
                          <p>
                            {t("runtimeSpec")}: {runtimeSpecText(row.runtimeSpec, zh)}
                          </p>
                          <p>
                            {t("appVersion")}: {row.runtimeVersion || t("unknown")}
                          </p>
                          <p>
                            {t("firstSeen")}: {observedTime(row.firstObservedAt, zh)}
                          </p>
                          <p>
                            {t("lastSeen")}: {observedTime(row.lastObservedAt, zh)}
                          </p>
                          {history && (
                            <p>
                              {t("sessionStatus")}: {status}
                            </p>
                          )}
                          <div className="detail-actions">
                            <button onClick={() => void copy(row.name, "nameCopied")}>
                              {t("copyName")}
                            </button>
                            <button onClick={() => void copy(row.endpoint, "idCopied")}>
                              {t("copyId")}
                            </button>
                            <button onClick={closeDetails}>{t("close")}</button>
                          </div>
                          <output>{copyStatus && t(copyStatus)}</output>
                        </section>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
