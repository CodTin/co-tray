import {
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"

import type { HistoryResponse, HistorySample } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { normalizeHistorySamples } from "./history-data"

export type UsageSample = HistorySample
export type UsageHistoryResult = HistoryResponse

type Metric = "balance" | "rate"
type MetricDescriptor = {
  value: (sample: UsageSample) => number | null
  valid: (sample: UsageSample) => number
  title: string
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
    title: "Balance",
    unit: "CU",
    label: "balanceHistory",
    noSamples: "noValidBalanceSamples",
  },
  rate: {
    value: (sample) => sample.rate,
    valid: (sample) => sample.rate_valid,
    title: "CU rate",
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
  const timestamps = samples
    .map((sample) => Date.parse(sample.collected_at))
    .filter((timestamp) => Number.isFinite(timestamp))
  if (!timestamps.length) return null
  return { start: Math.min(...timestamps), end: Math.max(...timestamps) }
}

function metricPoints(samples: UsageSample[], metric: Metric): Point[] {
  return samples.flatMap((sample, index) => {
    const timestamp = Date.parse(sample.collected_at)
    const value = sampleValue(sample, metric)
    if (!Number.isFinite(timestamp) || value === null) return []
    const previous = samples[index - 1]
    const previousTimestamp = previous ? Date.parse(previous.collected_at) : NaN
    return [
      {
        timestamp,
        value,
        sample,
        gapBefore:
          index > 0 &&
          (sampleValue(previous!, metric) === null ||
            !Number.isFinite(previousTimestamp) ||
            timestamp - previousTimestamp >= GAP_MS),
      },
    ]
  })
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

function pointTitle(metric: Metric, point: Point) {
  return `${metricDescriptors[metric].title}: ${valueText(metric, point.value)} · ${point.sample.collected_at}`
}

function nearestPoint(points: Point[], timestamp: number) {
  return points.reduce<Point | null>((nearest, point) => {
    if (!nearest || Math.abs(point.timestamp - timestamp) < Math.abs(nearest.timestamp - timestamp))
      return point
    return nearest
  }, null)
}

function MetricChart({
  metric,
  samples,
  domain,
  hoverTimestamp,
  onHoverTimestamp,
  onZoom,
  zh,
}: {
  metric: Metric
  samples: UsageSample[]
  domain: TimeDomain
  hoverTimestamp: number | null
  onHoverTimestamp: (timestamp: number | null) => void
  onZoom: (zoom: Zoom) => void
  zh: boolean
}) {
  const [dragStart, setDragStart] = useState<number | null>(null)
  const [dragEnd, setDragEnd] = useState<number | null>(null)
  const dragStartRef = useRef<number | null>(null)
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const points = metricPoints(samples, metric).filter(
    (point) => point.timestamp >= domain.start && point.timestamp <= domain.end,
  )
  const values = points.map((point) => point.value)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const chartDomain = domain
  const pointsWithCoordinates = points.map((point) => ({
    ...point,
    x: xFor(point.timestamp, chartDomain),
    y: HEIGHT - 20 - ((point.value - minimum) / (maximum - minimum || 1)) * (HEIGHT - 40),
  }))
  const segments: (typeof pointsWithCoordinates)[] = []
  let segment: typeof pointsWithCoordinates = []
  for (const point of pointsWithCoordinates) {
    if (point.gapBefore) {
      if (segment.length) segments.push(segment)
      segment = [point]
    } else segment.push(point)
  }
  if (segment.length) segments.push(segment)
  const hovered = hoverTimestamp === null ? null : nearestPoint(points, hoverTimestamp)
  const hoveredX = hoverTimestamp === null ? null : xFor(hoverTimestamp, chartDomain)
  const hoveredY = hovered
    ? HEIGHT - 20 - ((hovered.value - minimum) / (maximum - minimum || 1)) * (HEIGHT - 40)
    : null
  const dragLeft = dragStart === null || dragEnd === null ? null : Math.min(dragStart, dragEnd)
  const dragWidth = dragLeft === null ? null : Math.abs(dragEnd! - dragStart!)
  const descriptor = metricDescriptors[metric]
  const label = text(descriptor.label)
  const hasGap =
    samples.some((sample) => {
      const timestamp = Date.parse(sample.collected_at)
      return (
        timestamp >= domain.start && timestamp <= domain.end && sampleValue(sample, metric) === null
      )
    }) || points.some((point) => point.gapBefore)
  const handleMove = (event: ChartEvent) => {
    const x = pointX(event)
    if (dragStartRef.current !== null) {
      setDragEnd(x)
      return
    }
    onHoverTimestamp(timestampFor(x, chartDomain))
  }
  const applyZoom = (start: number, finish: number) => {
    if (finish - start < 8 || chartDomain.end <= chartDomain.start) return
    onZoom({
      start: timestampFor(start, chartDomain),
      end: timestampFor(finish, chartDomain),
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
      id={`usage-${metric}-history`}
      data-dashboard-chart={metric}
      tabIndex={-1}
      className="rounded-lg bg-[#ffffff80] p-4 focus:outline-2 focus:-outline-offset-2 focus:outline-[#0066cc] dark:bg-[#ffffff0d] dark:focus:outline-[#74b5ff]"
    >
      <figcaption className="font-semibold">{label}</figcaption>
      {points.length ? (
        <button
          type="button"
          aria-label={`${label}. ${text("dragToZoom")}`}
          className="mt-3 block w-full touch-none border-0 bg-transparent p-0 text-inherit"
          onPointerDown={(event) => {
            const x = pointX(event)
            dragStartRef.current = x
            setDragStart(x)
            setDragEnd(x)
          }}
          onMouseDown={(event) => {
            const x = pointX(event)
            dragStartRef.current = x
            setDragStart(x)
            setDragEnd(x)
          }}
          onPointerMove={handleMove}
          onMouseMove={handleMove}
          onPointerUp={handleUp}
          onMouseUp={handleUp}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return
            event.preventDefault()
            applyZoom(WIDTH / 4, (WIDTH * 3) / 4)
          }}
          onPointerCancel={() => {
            dragStartRef.current = null
            setDragStart(null)
            setDragEnd(null)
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
            data-domain={`${new Date(chartDomain.start).toISOString()}..${new Date(chartDomain.end).toISOString()}`}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="h-44 w-full"
            preserveAspectRatio="none"
          >
            {segments.map((items, index) => (
              <path
                key={index}
                d={items
                  .map((point, pointIndex) => `${pointIndex ? "L" : "M"}${point.x} ${point.y}`)
                  .join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {pointsWithCoordinates.map((point, index) => (
              <circle
                key={`${point.sample.collected_at}-${index}`}
                data-testid="usage-history-point"
                data-raw-value={String(point.value)}
                cx={point.x}
                cy={point.y}
                r="4"
                fill="currentColor"
              >
                <title>{pointTitle(metric, point)}</title>
              </circle>
            ))}
            {hoveredX !== null && (
              <>
                <line
                  x1={hoveredX}
                  x2={hoveredX}
                  y1="0"
                  y2={HEIGHT}
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  aria-hidden="true"
                />
                {hovered && hoveredY !== null && (
                  <>
                    <line
                      x1="0"
                      x2={WIDTH}
                      y1={hoveredY}
                      y2={hoveredY}
                      stroke="currentColor"
                      strokeDasharray="4 4"
                      aria-hidden="true"
                    />
                    <title>{pointTitle(metric, hovered)}</title>
                  </>
                )}
              </>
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
            <rect
              x="0"
              y="0"
              width={WIDTH}
              height={HEIGHT}
              fill="transparent"
              aria-label={text("dragToZoom")}
            />
          </svg>
        </button>
      ) : (
        <p className="mt-3 text-sm">{text(descriptor.noSamples)}</p>
      )}
      {points.length > 0 && hasGap && <p className="mt-2 text-sm">{text("collectionGap")}</p>}
    </figure>
  )
}

export function UsageCharts({ result, zh }: { result: UsageHistoryResult; zh: boolean }) {
  const samples = normalizeHistorySamples(result)
  const domain = timeDomain(samples)
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const [hoverTimestamp, setHoverTimestamp] = useState<number | null>(null)
  if (!domain) return <p>{translateDashboard("noValidBalanceSamples", zh)}</p>
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const activeDomain = zoom ?? domain
  return (
    <section aria-label={text("usageCharts")}>
      {zoom && (
        <button type="button" onClick={() => setZoom(null)}>
          {text("resetZoom")}
        </button>
      )}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <MetricChart
          metric="balance"
          samples={samples}
          domain={activeDomain}
          hoverTimestamp={hoverTimestamp}
          onHoverTimestamp={setHoverTimestamp}
          onZoom={setZoom}
          zh={zh}
        />
        <MetricChart
          metric="rate"
          samples={samples}
          domain={activeDomain}
          hoverTimestamp={hoverTimestamp}
          onHoverTimestamp={setHoverTimestamp}
          onZoom={setZoom}
          zh={zh}
        />
      </div>
    </section>
  )
}
