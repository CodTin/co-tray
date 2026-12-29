import {
  memo,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"

import type { HistoryResponse, HistorySample } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { normalizeHistorySamples } from "./history-data"

import "./usage.css"

export type UsageSample = HistorySample
export type UsageHistoryResult = HistoryResponse

type Metric = "balance" | "rate"
type MetricDescriptor = {
  value: (sample: UsageSample) => number | null
  valid: (sample: UsageSample) => number
  title: TranslationKey
  unit: string
  label: TranslationKey
  noSamples: TranslationKey
}
type TimeDomain = { start: number; end: number }
type Zoom = TimeDomain
type Point = {
  timestamp: number
  value: number
  sample: UsageSample
  gapBefore: boolean
}

const WIDTH = 640
const HEIGHT = 180
const GAP_MS = 2 * 60 * 1000

const metricDescriptors: Record<Metric, MetricDescriptor> = {
  balance: {
    value: (sample) => sample.balance,
    valid: (sample) => sample.balance_valid,
    title: "balance",
    unit: "CU",
    label: "balanceHistory",
    noSamples: "noValidBalanceSamples",
  },
  rate: {
    value: (sample) => sample.rate,
    valid: (sample) => sample.rate_valid,
    title: "cuRate",
    unit: "CU/h",
    label: "rateHistory",
    noSamples: "noRateSamples",
  },
}

function sampleValue(sample: UsageSample, metric: Metric) {
  const descriptor = metricDescriptors[metric]
  const value = descriptor.value(sample)
  const valid = descriptor.valid(sample)
  return valid === 1 && typeof value === "number" && Number.isFinite(value) ? value : null
}

function timeDomain(samples: UsageSample[]): TimeDomain | null {
  let start = Infinity
  let end = -Infinity
  for (const sample of samples) {
    const timestamp = Date.parse(sample.collected_at)
    if (!Number.isFinite(timestamp)) continue
    start = Math.min(start, timestamp)
    end = Math.max(end, timestamp)
  }
  return start <= end ? { start, end } : null
}

function xFor(timestamp: number, domain: TimeDomain) {
  if (domain.end <= domain.start) return WIDTH / 2
  return ((timestamp - domain.start) / (domain.end - domain.start)) * WIDTH
}

function timestampFor(x: number, domain: TimeDomain) {
  if (domain.end <= domain.start) return domain.start
  return domain.start + (x / WIDTH) * (domain.end - domain.start)
}

type ChartEvent = ReactPointerEvent<HTMLElement> | ReactMouseEvent<HTMLElement>

function pointX(event: ChartEvent) {
  const rect = event.currentTarget.getBoundingClientRect()
  const width = rect.width || WIDTH
  const left = rect.width ? rect.left : 0
  return Math.max(0, Math.min(WIDTH, ((event.clientX - left) / width) * WIDTH))
}

function valueText(metric: Metric, value: number) {
  const unit = metricDescriptors[metric].unit
  const raw = String(value)
  const formatted = value.toFixed(2)
  return raw === formatted ? `${formatted} ${unit}` : `${formatted} ${unit} (${raw} ${unit})`
}

type PlotPoint = Point & { x: number; y: number }

function buildPlot(samples: UsageSample[], metric: Metric, domain: TimeDomain) {
  const points: Point[] = []
  let minimum = Infinity
  let maximum = -Infinity
  let previousTimestamp: number | null = null
  let hasGap = false
  for (const sample of samples) {
    const timestamp = Date.parse(sample.collected_at)
    if (timestamp < domain.start || timestamp > domain.end) continue
    const value = sampleValue(sample, metric)
    if (!Number.isFinite(timestamp) || value === null) {
      hasGap = true
      previousTimestamp = null
      continue
    }
    const gapBefore = previousTimestamp === null || timestamp - previousTimestamp >= GAP_MS
    if (gapBefore && points.length > 0) hasGap = true
    points.push({ timestamp, value, sample, gapBefore })
    minimum = Math.min(minimum, value)
    maximum = Math.max(maximum, value)
    previousTimestamp = timestamp
  }
  const coordinates = points.map((point) => ({
    ...point,
    x: xFor(point.timestamp, domain),
    y:
      minimum === maximum
        ? HEIGHT / 2
        : HEIGHT - 20 - ((point.value - minimum) / (maximum - minimum)) * (HEIGHT - 40),
  }))
  const segments: PlotPoint[][] = []
  for (const point of coordinates) {
    if (point.gapBefore) segments.push([])
    segments[segments.length - 1]!.push(point)
  }
  return { minimum, maximum, coordinates, segments, hasGap }
}

const Series = memo(function Series({
  plot,
  metric,
  id,
  overview,
  zh,
}: {
  plot: ReturnType<typeof buildPlot>
  metric: Metric
  id: string
  overview: boolean
  zh: boolean
}) {
  const title = translateDashboard(metricDescriptors[metric].title, zh)
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="currentColor" stopOpacity=".14" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      {plot.segments.map((items, index) => {
        const points = items.map(({ x, y }) => `${x},${y}`).join(" ")
        return (
          <g key={index}>
            {items.length > 1 && (
              <polygon
                points={`${items[0]!.x},${HEIGHT} ${points} ${items[items.length - 1]!.x},${HEIGHT}`}
                fill={`url(#${id})`}
              />
            )}
            <path
              d={`M${points}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {(plot.coordinates.length < 48 || items.length === 1) &&
              items.map((point, i) => (
                <circle
                  key={i}
                  data-testid={overview ? undefined : "usage-history-point"}
                  data-raw-value={overview ? undefined : String(point.value)}
                  cx={point.x}
                  cy={point.y}
                  r="2"
                  stroke="currentColor"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  fill="currentColor"
                >
                  <title>
                    {title}: {valueText(metric, point.value)} · {point.sample.collected_at}
                  </title>
                </circle>
              ))}
          </g>
        )
      })}
    </>
  )
})

function timeFormatter(zh: boolean, detailed: boolean, includeYear: boolean) {
  return new Intl.DateTimeFormat(zh ? "zh-CN" : "en", {
    year: includeYear ? "numeric" : undefined,
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: detailed ? "2-digit" : undefined,
    hourCycle: "h23",
  })
}

function nearestIndex(points: PlotPoint[], timestamp: number) {
  let left = 0
  let right = points.length - 1
  while (left < right) {
    const middle = Math.floor((left + right) / 2)
    if (points[middle]!.timestamp < timestamp) left = middle + 1
    else right = middle
  }
  return left > 0 && timestamp - points[left - 1]!.timestamp <= points[left]!.timestamp - timestamp
    ? left - 1
    : left
}

function MetricChart({
  metric,
  samples,
  domain,
  hoverTimestamp,
  onHoverTimestamp,
  onZoom,
  onReset,
  overview,
  zh,
}: {
  metric: Metric
  samples: UsageSample[]
  domain: TimeDomain
  hoverTimestamp: number | null
  onHoverTimestamp: (timestamp: number | null) => void
  onZoom: (zoom: Zoom) => void
  onReset: (() => void) | null
  overview: boolean
  zh: boolean
}) {
  const [dragStart, setDragStart] = useState<number | null>(null)
  const [dragEnd, setDragEnd] = useState<number | null>(null)
  const dragStartRef = useRef<number | null>(null)
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const plot = useMemo(() => buildPlot(samples, metric, domain), [samples, metric, domain])
  const { coordinates: points, minimum, maximum, hasGap } = plot
  const hoveredIndex =
    hoverTimestamp === null ? points.length - 1 : nearestIndex(points, hoverTimestamp)
  const current = points[hoveredIndex]
  const hoveredX = hoverTimestamp === null ? null : xFor(hoverTimestamp, domain)
  const id = overview ? "overview-trend" : `usage-${metric}-history`
  const descriptor = metricDescriptors[metric]
  const label = text(overview ? "balanceTrend" : descriptor.label)
  const dragLeft = dragStart === null || dragEnd === null ? null : Math.min(dragStart, dragEnd)
  const dragWidth = dragLeft === null ? null : Math.abs(dragEnd! - dragStart!)
  const showSeconds = domain.end - domain.start < 60_000
  const includeYear =
    new Date(domain.start).getUTCFullYear() !== new Date(domain.end).getUTCFullYear()
  const readingTime = useMemo(() => timeFormatter(zh, true, includeYear), [zh, includeYear])
  const axisTime = useMemo(
    () => timeFormatter(zh, showSeconds, includeYear),
    [zh, showSeconds, includeYear],
  )
  const digits = maximum !== minimum && maximum - minimum < 0.01 ? 4 : 2
  const startDrag = (event: ChartEvent) => {
    if (dragStartRef.current !== null || event.button !== 0) return
    const x = pointX(event)
    dragStartRef.current = x
    setDragStart(x)
    setDragEnd(x)
  }
  const handleMove = (event: ChartEvent) => {
    const x = pointX(event)
    if (dragStartRef.current !== null) {
      setDragEnd(x)
      return
    }
    onHoverTimestamp(timestampFor(x, domain))
  }
  const applyZoom = (start: number, finish: number) => {
    if (finish - start < 8 || domain.end <= domain.start) return
    onHoverTimestamp(null)
    onZoom({
      start: timestampFor(start, domain),
      end: timestampFor(finish, domain),
    })
  }
  const handleUp = (event: ChartEvent) => {
    if (dragStartRef.current === null) return
    const end = pointX(event)
    const start = Math.min(dragStartRef.current, end)
    const finish = Math.max(dragStartRef.current, end)
    dragStartRef.current = null
    setDragStart(null)
    setDragEnd(null)
    applyZoom(start, finish)
  }
  return (
    <figure
      id={id}
      data-dashboard-chart={overview ? undefined : metric}
      tabIndex={-1}
      className="surface history-chart"
      data-metric={metric}
    >
      <figcaption>
        <span className="chart-title">{label}</span>
        {points.length > 0 && hasGap && <span className="chart-gap">{text("collectionGap")}</span>}
        {onReset ? (
          <button type="button" className="chart-reset" onClick={onReset}>
            {text("resetZoom")}
          </button>
        ) : overview ? (
          <span className="chart-range">{text("last7Days")}</span>
        ) : null}
      </figcaption>
      {current ? (
        <>
          <div
            id={`${id}-reading`}
            className="chart-reading"
            aria-live={hoverTimestamp !== null ? "polite" : "off"}
            aria-atomic="true"
          >
            <strong>
              {hoverTimestamp !== null && Number(current.value.toFixed(2)) !== current.value
                ? String(current.value)
                : current.value.toFixed(2)}
            </strong>{" "}
            <span>{descriptor.unit}</span>{" "}
            <time dateTime={current.sample.collected_at} title={current.sample.collected_at}>
              {readingTime.format(current.timestamp)} UTC
            </time>
          </div>
          <span className="sr-only" id={`${id}-keyboard`}>
            {text("chartKeyboardHint")}
          </span>
          <div className="chart-plot">
            <div className="chart-scale" aria-hidden="true">
              <span>{maximum.toFixed(digits)}</span>
              {maximum !== minimum && <span>{minimum.toFixed(digits)}</span>}
            </div>
            <button
              type="button"
              aria-label={`${label}. ${text("dragToZoom")}`}
              aria-describedby={`${id}-reading ${id}-keyboard`}
              title={text("dragToZoom")}
              className="chart-canvas"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture?.(event.pointerId)
                startDrag(event)
              }}
              onMouseDown={startDrag}
              onPointerMove={handleMove}
              onMouseMove={handleMove}
              onPointerUp={handleUp}
              onMouseUp={handleUp}
              onBlur={() => onHoverTimestamp(null)}
              onKeyDown={(event) => {
                const { key } = event
                if (key === "Enter" || key === " ") {
                  event.preventDefault()
                  applyZoom(WIDTH / 4, (WIDTH * 3) / 4)
                } else if (key === "Escape") {
                  onHoverTimestamp(null)
                } else if (
                  key === "ArrowLeft" ||
                  key === "ArrowRight" ||
                  key === "Home" ||
                  key === "End"
                ) {
                  event.preventDefault()
                  const index =
                    key === "Home"
                      ? 0
                      : key === "End"
                        ? points.length - 1
                        : hoveredIndex + (key === "ArrowLeft" ? -1 : 1)
                  onHoverTimestamp(
                    points[Math.max(0, Math.min(points.length - 1, index))]!.timestamp,
                  )
                }
              }}
              onPointerCancel={() => {
                dragStartRef.current = null
                setDragStart(null)
                setDragEnd(null)
                onHoverTimestamp(null)
              }}
              onPointerLeave={() => {
                if (dragStart === null) onHoverTimestamp(null)
              }}
              onMouseLeave={() => {
                if (dragStart === null) onHoverTimestamp(null)
              }}
            >
              <svg
                role="img"
                aria-label={label}
                data-domain={`${new Date(domain.start).toISOString()}..${new Date(domain.end).toISOString()}`}
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                preserveAspectRatio="none"
              >
                <Series plot={plot} metric={metric} id={`${id}-fill`} zh={zh} overview={overview} />
                {hoveredX !== null && (
                  <g aria-hidden="true" stroke="currentColor">
                    <line
                      x1={hoveredX}
                      x2={hoveredX}
                      y1="0"
                      y2={HEIGHT}
                      strokeDasharray="4 4"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1="0"
                      x2={WIDTH}
                      y1={current.y}
                      y2={current.y}
                      strokeDasharray="4 4"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                )}
                {dragLeft !== null && dragWidth !== null && (
                  <rect
                    x={dragLeft}
                    y="0"
                    width={dragWidth}
                    height={HEIGHT}
                    fill="currentColor"
                    fillOpacity="0.12"
                    aria-hidden="true"
                  />
                )}
              </svg>
              {hoveredX !== null && (
                <span
                  aria-hidden="true"
                  className="chart-marker"
                  style={{
                    left: `${(current.x / WIDTH) * 100}%`,
                    top: `${(current.y / HEIGHT) * 100}%`,
                  }}
                />
              )}
            </button>
            <div className="chart-time" aria-hidden="true">
              <span>{axisTime.format(domain.start)}</span>
              {domain.end !== domain.start && <span>{axisTime.format(domain.end)}</span>}
            </div>
          </div>
        </>
      ) : (
        <p className="chart-empty">{text(descriptor.noSamples)}</p>
      )}
    </figure>
  )
}

function HistoryCharts({
  samples,
  zh,
  overview,
}: {
  samples: UsageSample[]
  zh: boolean
  overview: boolean
}) {
  const domain = useMemo(() => timeDomain(samples), [samples])
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const [hoverTimestamp, setHoverTimestamp] = useState<number | null>(null)
  if (!domain) return <p>{translateDashboard("noValidBalanceSamples", zh)}</p>
  const shared = {
    samples,
    domain: zoom ?? domain,
    hoverTimestamp,
    onHoverTimestamp: setHoverTimestamp,
    onZoom: setZoom,
    zh,
    overview,
  }
  const balance = (
    <MetricChart
      {...shared}
      metric="balance"
      onReset={
        zoom
          ? () => {
              setHoverTimestamp(null)
              setZoom(null)
            }
          : null
      }
    />
  )
  if (overview) return balance
  return (
    <section className="usage-charts" aria-label={translateDashboard("usageCharts", zh)}>
      {balance}
      <MetricChart {...shared} metric="rate" onReset={null} />
    </section>
  )
}

export function OverviewChart({ samples, zh }: { samples: UsageSample[]; zh: boolean }) {
  return <HistoryCharts samples={samples} zh={zh} overview />
}

export function UsageCharts({ result, zh }: { result: UsageHistoryResult; zh: boolean }) {
  const samples = useMemo(() => normalizeHistorySamples(result), [result])
  return <HistoryCharts samples={samples} zh={zh} overview={false} />
}
