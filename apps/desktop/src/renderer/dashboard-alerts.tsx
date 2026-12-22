import type { Electroview } from "electrobun/view"
import { useEffect, useState } from "react"

import type { AlertRules, DesktopRPC } from "../rpc"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>

export function AlertsPage({ rpc, zh }: { rpc: RPC; zh: boolean }) {
  const [rules, setRules] = useState<AlertRules | null>(null)
  const [error, setError] = useState(false)
  const [pending, setPending] = useState(false)
  const [threshold, setThreshold] = useState("")
  const [rateLimit, setRateLimit] = useState("")
  useEffect(() => {
    let active = true
    void rpc.request
      .alertRules()
      .then((result) => {
        if (!active) return
        if (result.rules) {
          setRules(result.rules)
          setRateLimit(result.rules.rateLimit == null ? "" : String(result.rules.rateLimit))
        } else setError(true)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [rpc])
  async function save(next: AlertRules) {
    setPending(true)
    setError(false)
    try {
      const result = await rpc.request.setAlertRules(next)
      if (result.rules) {
        setRules(result.rules)
        void rpc.request.refreshPanel({ manual: false }).catch(() => {})
      } else setError(true)
    } catch {
      setError(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <section aria-label={zh ? "提醒规则" : "Alert rules"}>
      <h2>{zh ? "规则" : "Rules"}</h2>
      {error && (
        <p role="alert">
          {zh ? "无法加载或保存提醒规则。" : "Unable to load or save alert rules."}
        </p>
      )}
      {!rules ? (
        <p>{zh ? "加载中…" : "Loading…"}</p>
      ) : (
        <fieldset disabled={pending}>
          <legend>{zh ? "低余额" : "Low balance"}</legend>
          {rules.thresholds.map((rule) => (
            <div key={rule.value}>
              <label>
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(event) =>
                    void save({
                      ...rules,
                      thresholds: rules.thresholds.map((item) =>
                        item.value === rule.value
                          ? { ...item, enabled: event.target.checked }
                          : item,
                      ),
                    })
                  }
                />{" "}
                {rule.value} CU
              </label>{" "}
              <button
                type="button"
                onClick={() =>
                  void save({
                    ...rules,
                    thresholds: rules.thresholds.filter((item) => item.value !== rule.value),
                  })
                }
              >
                {zh ? "删除" : "Remove"}
              </button>
            </div>
          ))}
          <label>
            {zh ? "新阈值 (CU)" : "New threshold (CU)"}{" "}
            <input
              type="number"
              min="0.01"
              step="any"
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
            />
          </label>{" "}
          <button
            type="button"
            disabled={
              !Number.isFinite(Number(threshold)) ||
              Number(threshold) <= 0 ||
              rules.thresholds.some((rule) => rule.value === Number(threshold))
            }
            onClick={() => {
              void save({
                ...rules,
                thresholds: [...rules.thresholds, { value: Number(threshold), enabled: true }],
              })
              setThreshold("")
            }}
          >
            {zh ? "添加" : "Add"}
          </button>
          <div>
            <label>
              <input
                type="checkbox"
                checked={rules.zeroEnabled}
                onChange={(event) => void save({ ...rules, zeroEnabled: event.target.checked })}
              />{" "}
              {zh ? "余额耗尽 (0 CU)" : "Balance exhausted (0 CU)"}
            </label>
          </div>
          <div>
            <label>
              <input
                type="checkbox"
                checked={rules.authEnabled ?? true}
                onChange={(event) => void save({ ...rules, authEnabled: event.target.checked })}
              />{" "}
              {zh ? "授权失效" : "Authorization invalid"}
            </label>
          </div>
          <div>
            <label>
              <input
                type="checkbox"
                checked={rules.failureEnabled ?? false}
                onChange={(event) => void save({ ...rules, failureEnabled: event.target.checked })}
              />{" "}
              {zh ? "连续 3 次采集失败" : "3 consecutive collection failures"}
            </label>
          </div>
          <div>
            <label>
              <input
                type="checkbox"
                checked={rules.rateEnabled ?? false}
                disabled={rules.rateLimit == null}
                onChange={(event) => void save({ ...rules, rateEnabled: event.target.checked })}
              />{" "}
              {zh ? "高费率" : "High rate"}
            </label>
            <label>
              {zh ? "费率上限 (CU/小时)" : "Rate limit (CU/hour)"}{" "}
              <input
                type="number"
                min="0"
                step="any"
                value={rateLimit}
                onChange={(event) => setRateLimit(event.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={
                rateLimit.trim() === "" ||
                !Number.isFinite(Number(rateLimit)) ||
                Number(rateLimit) < 0
              }
              onClick={() => void save({ ...rules, rateLimit: Number(rateLimit) })}
            >
              {zh ? "设置上限" : "Set limit"}
            </button>
          </div>
        </fieldset>
      )}
      <h2>{zh ? "历史" : "History"}</h2>
      <p>{zh ? "即将推出。" : "Coming soon."}</p>
    </section>
  )
}
