import { translateDashboard, type TranslationKey } from "./dashboard-i18n"

export type BalanceChangeSample = {
  collected_at: string
  balance: number | null
  balance_valid: number
}

export type BalanceChangeHistory = {
  balances: { collected_at: string; balance: number }[]
  samples: BalanceChangeSample[]
}

type BalanceChangePeriod = "day" | "week" | "month"
type ValidSample = BalanceChangeSample & { timestamp: number; order: number; balance: number }
type PeriodSamples = {
  key: string
  samples: ValidSample[]
}

const periods: { key: BalanceChangePeriod; label: TranslationKey }[] = [
  { key: "day", label: "daily" },
  { key: "week", label: "weekly" },
  { key: "month", label: "monthly" },
]

function periodKey(timestamp: number, period: BalanceChangePeriod) {
  const date = new Date(timestamp)
  if (period === "month") return date.toISOString().slice(0, 7)
  const day = date.getUTCDay()
  if (period === "week") {
    const monday = new Date(timestamp)
    monday.setUTCDate(monday.getUTCDate() - (day === 0 ? 6 : day - 1))
    return monday.toISOString().slice(0, 10)
  }
  return date.toISOString().slice(0, 10)
}

function validSamples(result: BalanceChangeHistory): ValidSample[] {
  const samples = result.samples.length
    ? result.samples
    : result.balances.map(({ collected_at, balance }) => ({
        collected_at,
        balance,
        balance_valid: 1,
      }))
  return samples
    .map((sample, order) => {
      const timestamp = Date.parse(sample.collected_at)
      return {
        ...sample,
        timestamp,
        order,
        balance: sample.balance as number,
      }
    })
    .filter(
      (sample) =>
        sample.balance_valid === 1 &&
        Number.isFinite(sample.balance) &&
        Number.isFinite(sample.timestamp),
    )
    .sort((left, right) => left.timestamp - right.timestamp || left.order - right.order)
}

function groupSamples(samples: ValidSample[], period: BalanceChangePeriod): PeriodSamples[] {
  const groups = new Map<string, ValidSample[]>()
  for (const sample of samples) {
    const key = periodKey(sample.timestamp, period)
    const group = groups.get(key)
    if (group) group.push(sample)
    else groups.set(key, [sample])
  }
  return [...groups]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, grouped]) => ({ key, samples: grouped }))
}

function formatPeriod(key: string, period: BalanceChangePeriod, zh: boolean) {
  if (period === "month") return key
  const date = new Date(`${key}T00:00:00.000Z`)
  return date.toLocaleDateString(zh ? "zh-CN" : "en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}

function formatSampleTime(timestamp: number, zh: boolean) {
  return new Date(timestamp).toLocaleString(zh ? "zh-CN" : "en")
}

function PeriodRows({
  groups,
  period,
  zh,
}: {
  groups: PeriodSamples[]
  period: BalanceChangePeriod
  zh: boolean
}) {
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  return (
    <div className="mt-3 grid gap-2">
      {groups.map((group) => {
        const first = group.samples[0]!
        const last = group.samples[group.samples.length - 1]!
        const distinctTimes = new Set(group.samples.map((sample) => sample.timestamp)).size
        const change = distinctTimes >= 2 ? last.balance - first.balance : undefined
        return (
          <article
            key={group.key}
            className="rounded-lg bg-[#ffffff80] p-3 dark:bg-[#ffffff0d]"
            data-balance-change-period={period}
            data-period-key={group.key}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <strong>{formatPeriod(group.key, period, zh)}</strong>
              {change === undefined ? (
                <span>{text("notEnoughDistinctSamples")}</span>
              ) : (
                <strong>
                  {change >= 0 ? "+" : ""}
                  {change.toFixed(2)} CU
                </strong>
              )}
            </div>
            <small className="mt-1 block">
              {text("actualCoverage")}: {formatSampleTime(first.timestamp, zh)} –{" "}
              {formatSampleTime(last.timestamp, zh)}
            </small>
            {change !== undefined && (
              <small className="mt-1 block text-[#62646d] dark:text-[#b3b5bf]">
                {text("balanceNetChangeFormula")}
              </small>
            )}
          </article>
        )
      })}
    </div>
  )
}

export function UsageBalanceChange({ result, zh }: { result: BalanceChangeHistory; zh: boolean }) {
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const samples = validSamples(result)
  if (!samples.length) return <p>{text("noValidBalanceSamples")}</p>
  return (
    <section aria-label={text("balanceNetChange")} className="mt-6">
      <h2 className="text-xl font-semibold">{text("balanceNetChange")}</h2>
      <p className="mt-1 text-sm text-[#62646d] dark:text-[#b3b5bf]">
        {text("balanceNetChangeFormula")}
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {periods.map(({ key, label }) => (
          <section
            key={key}
            aria-label={text(label)}
            className="rounded-lg bg-[#ffffff40] p-4 dark:bg-[#ffffff08]"
            data-balance-change-group={key}
          >
            <h3 className="text-lg font-semibold">{text(label)}</h3>
            <PeriodRows groups={groupSamples(samples, key)} period={key} zh={zh} />
          </section>
        ))}
      </div>
    </section>
  )
}
