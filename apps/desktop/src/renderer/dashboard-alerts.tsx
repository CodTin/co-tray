import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import { errorText, type ErrorCode } from "../errors"
import type { AlertEvent, AlertRules, DesktopRPC } from "../rpc"

type RPC = {
  request: Pick<
    ReturnType<typeof Electroview.defineRPC<DesktopRPC>>["request"],
    | "alertEvents"
    | "alertRules"
    | "markAlertHistoryRead"
    | "clearHistory"
    | "setAlertRules"
    | "refreshPanel"
  >
}

export function AlertsPage({
  rpc,
  zh,
  refreshKey = 0,
}: {
  rpc: RPC
  zh: boolean
  refreshKey?: number
}) {
  const [settings, setSettings] = useState<{ accountId: string; rules: AlertRules }>()
  const rules = settings?.rules
  const [error, setError] = useState<ErrorCode>()
  const [pending, setPending] = useState(false)
  const [threshold, setThreshold] = useState("")
  const [rateLimit, setRateLimit] = useState("")
  const [history, setHistory] = useState<{ accountId: string; events: AlertEvent[] }>()
  const eventAccount = history?.accountId
  const events = history?.events
  const [historyError, setHistoryError] = useState<ErrorCode>()
  const [historyPending, setHistoryPending] = useState(false)
  const [confirmClear, setConfirmClear] = useState<string>()
  const [clearError, setClearError] = useState<ErrorCode>()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const historyVersion = useRef(0)
  useEffect(() => {
    if (confirmClear && dialogRef.current) {
      if (typeof dialogRef.current.showModal === "function") dialogRef.current.showModal()
      else dialogRef.current.setAttribute("open", "")
    }
  }, [confirmClear])
  useEffect(() => {
    let active = true
    const version = ++historyVersion.current
    void rpc.request
      .alertEvents()
      .then((result) => {
        if (!active || version !== historyVersion.current) return
        if (result.events) {
          setConfirmClear((id) => (id === result.accountId ? id : undefined))
          setHistory(result)
          setHistoryError(undefined)
        } else setHistoryError("alertHistoryFailed")
      })
      .catch(() => {
        if (active && version === historyVersion.current) setHistoryError("alertHistoryFailed")
      })
    return () => {
      active = false
    }
  }, [rpc, refreshKey])
  async function updateHistory(action: "read" | "clear") {
    if (!eventAccount || (action === "clear" && confirmClear !== eventAccount)) return
    historyVersion.current++
    setHistoryPending(true)
    setHistoryError(undefined)
    setClearError(undefined)
    try {
      const result =
        action === "read"
          ? await rpc.request.markAlertHistoryRead({ accountId: eventAccount })
          : await rpc.request.clearHistory({ accountId: eventAccount, scope: "alerts" })
      if ("errorCode" in result && result.errorCode) {
        if (action === "clear") setClearError(result.errorCode)
        else
          setHistoryError(
            result.errorCode === "alertsCancelled" ? result.errorCode : "alertHistoryFailed",
          )
        return
      }
      historyVersion.current++
      setHistory((previous) => {
        if (previous?.accountId !== eventAccount) return previous
        const events =
          action === "clear" ? [] : previous.events.map((event) => ({ ...event, read: true }))
        return { accountId: eventAccount, events }
      })
      setConfirmClear(undefined)
    } catch {
      if (action === "clear") setClearError("historyCleanupFailed")
      else setHistoryError("alertHistoryFailed")
    } finally {
      setHistoryPending(false)
    }
  }
  useEffect(() => {
    let active = true
    void rpc.request
      .alertRules()
      .then((result) => {
        if (!active) return
        if (result.rules) {
          setSettings(result)
          setRateLimit(result.rules.rateLimit == null ? "" : String(result.rules.rateLimit))
        } else setError(result.errorCode)
      })
      .catch(() => {
        if (active) setError("alertsFailed")
      })
    return () => {
      active = false
    }
  }, [rpc])
  async function save(next: AlertRules) {
    if (!settings) return
    const accountId = settings.accountId
    setPending(true)
    setError(undefined)
    try {
      const result = await rpc.request.setAlertRules({ accountId, rules: next })
      if (result.rules) {
        setSettings((current) =>
          current?.accountId === accountId ? { accountId, rules: result.rules } : current,
        )
        void rpc.request.refreshPanel({ manual: false }).catch(() => {})
      } else setError(result.errorCode)
    } catch {
      setError("alertsFailed")
    } finally {
      setPending(false)
    }
  }
  return (
    <section aria-label={zh ? "提醒规则" : "Alert rules"}>
      <h2>{zh ? "规则" : "Rules"}</h2>
      {error && <p role="alert">{errorText(error, zh)}</p>}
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
      {historyError && <p role="alert">{errorText(historyError, zh)}</p>}
      {!events ? (
        <p>{zh ? "加载中…" : "Loading…"}</p>
      ) : (
        <>
          <button
            type="button"
            disabled={historyPending || !events.some((event) => !event.read)}
            onClick={() => void updateHistory("read")}
          >
            {zh ? "全部标记已读" : "Mark all read"}
          </button>{" "}
          <button
            type="button"
            disabled={historyPending || !eventAccount || events.length === 0}
            onClick={() => {
              setClearError(undefined)
              setConfirmClear(eventAccount)
            }}
          >
            {zh ? "清空历史" : "Clear history"}
          </button>
          {events.length === 0 ? (
            <p>{zh ? "暂无提醒。" : "No alerts yet."}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>{zh ? "时间" : "Time"}</th>
                  <th>{zh ? "类型" : "Type"}</th>
                  <th>{zh ? "数值" : "Value"}</th>
                  <th>{zh ? "状态" : "Status"}</th>
                </tr>
              </thead>
              <tbody>
                {events
                  .slice()
                  .reverse()
                  .map((event) => (
                    <tr key={event.id}>
                      <td>
                        <time dateTime={event.occurredAt}>
                          {new Date(event.occurredAt).toLocaleString(zh ? "zh-CN" : "en-US")}
                        </time>
                      </td>
                      <td>
                        {event.type === "lowBalance"
                          ? zh
                            ? "低余额"
                            : "Low balance"
                          : event.type === "zeroBalance"
                            ? zh
                              ? "余额耗尽"
                              : "Balance exhausted"
                            : event.type === "highRate"
                              ? zh
                                ? "高费率"
                                : "High rate"
                              : event.type === "authorizationInvalid"
                                ? zh
                                  ? "授权失效"
                                  : "Authorization invalid"
                                : event.type === "collectionFailure"
                                  ? zh
                                    ? "采集失败"
                                    : "Collection failure"
                                  : event.type}
                      </td>
                      <td>
                        {event.value === null
                          ? "—"
                          : event.type === "lowBalance" || event.type === "zeroBalance"
                            ? `${event.value} CU`
                            : String(event.value)}
                      </td>
                      <td>{event.read ? (zh ? "已读" : "Read") : zh ? "未读" : "Unread"}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {confirmClear && confirmClear === eventAccount && (
        <dialog
          ref={dialogRef}
          aria-label={zh ? "确认清空提醒历史" : "Confirm clear alert history"}
          onCancel={() => setConfirmClear(undefined)}
        >
          <p>{zh ? "清空当前账号的所有提醒历史？" : "Clear all alert history for this account?"}</p>
          {clearError && <p role="alert">{errorText(clearError, zh)}</p>}
          <button
            type="button"
            disabled={historyPending}
            onClick={() => setConfirmClear(undefined)}
          >
            {zh ? "取消" : "Cancel"}
          </button>{" "}
          <button
            type="button"
            disabled={historyPending}
            onClick={() => void updateHistory("clear")}
          >
            {zh ? "确认清空" : "Confirm clear"}
          </button>
        </dialog>
      )}
    </section>
  )
}
