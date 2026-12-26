import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import { alertLabels, alertValue } from "../alert-labels"
import { errorText, type ErrorCode } from "../errors"
import {
  COLLECTION_FAILURE_THRESHOLD,
  type AlertEvent,
  type AlertRules,
  type DesktopRPC,
} from "../rpc"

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

function AlertSkeleton({ label }: { label: string }) {
  return (
    <output
      aria-label={label}
      className="mt-2 block h-16 rounded-lg bg-[#282b4010] motion-safe:animate-pulse dark:bg-[#ffffff12]"
    />
  )
}

export function AlertsPage({
  rpc,
  zh,
  refreshKey = 0,
  clearHistory = rpc.request.clearHistory,
}: {
  rpc: RPC
  zh: boolean
  refreshKey?: number
  clearHistory?: RPC["request"]["clearHistory"]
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
          : await clearHistory({ accountId: eventAccount, scope: "alerts" })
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
    if (settings) return
    let active = true
    void rpc.request
      .alertRules()
      .then((result) => {
        if (!active) return
        if (result.rules) {
          setError(undefined)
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
  }, [rpc, refreshKey, settings])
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
    <section
      aria-label={zh ? "提醒规则" : "Alert rules"}
      className="text-sm [&_button]:cursor-pointer [&_button]:rounded-md [&_button]:bg-[#282b4010] [&_button]:px-3 [&_button]:py-1 [&_button]:font-medium hover:[&_button]:bg-[#282b401a] disabled:[&_button]:cursor-default disabled:[&_button]:opacity-50 dark:[&_button]:bg-[#ffffff12] dark:hover:[&_button]:bg-[#ffffff20] [&_h2]:text-base [&_h2]:font-semibold [&_input[type=number]]:w-24 [&_input[type=number]]:rounded-md [&_input[type=number]]:border [&_input[type=number]]:border-[#15182940] [&_input[type=number]]:bg-[#ffffff80] [&_input[type=number]]:px-2 [&_input[type=number]]:py-1 dark:[&_input[type=number]]:border-[#ffffff40] dark:[&_input[type=number]]:bg-[#ffffff0d] [&_label]:inline-flex [&_label]:items-center [&_label]:gap-2"
    >
      <h2>{zh ? "规则" : "Rules"}</h2>
      {error && <p role="alert">{errorText(error, zh)}</p>}
      {!rules ? (
        !error && <AlertSkeleton label={zh ? "正在加载提醒规则" : "Loading alert rules"} />
      ) : (
        <fieldset
          disabled={pending}
          className="mt-2 grid min-w-0 gap-3 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{alertLabels.lowBalance[zh ? 1 : 0]}</span>
            {rules.thresholds.map((rule) => (
              <div key={rule.value} className="inline-flex items-center gap-2">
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
          </div>
          <div className="flex flex-wrap items-center gap-3">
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
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label>
              <input
                type="checkbox"
                checked={rules.zeroEnabled}
                onChange={(event) => void save({ ...rules, zeroEnabled: event.target.checked })}
              />{" "}
              {zh ? "余额耗尽 (0 CU)" : "Balance exhausted (0 CU)"}
            </label>
            <label>
              <input
                type="checkbox"
                checked={rules.authEnabled ?? true}
                onChange={(event) => void save({ ...rules, authEnabled: event.target.checked })}
              />{" "}
              {alertLabels.authorizationInvalid[zh ? 1 : 0]}
            </label>
            <label>
              <input
                type="checkbox"
                checked={rules.failureEnabled ?? false}
                onChange={(event) => void save({ ...rules, failureEnabled: event.target.checked })}
              />{" "}
              {zh
                ? `连续 ${COLLECTION_FAILURE_THRESHOLD} 次采集失败`
                : `${COLLECTION_FAILURE_THRESHOLD} consecutive collection failures`}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label>
              <input
                type="checkbox"
                checked={rules.rateEnabled ?? false}
                disabled={rules.rateLimit == null}
                onChange={(event) => void save({ ...rules, rateEnabled: event.target.checked })}
              />{" "}
              {alertLabels.highRate[zh ? 1 : 0]}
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
      <div className="mt-5 mb-2 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">{zh ? "历史" : "History"}</h2>
        {events && (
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
          </>
        )}
      </div>
      {historyError && <p role="alert">{errorText(historyError, zh)}</p>}
      {!events ? (
        !historyError && <AlertSkeleton label={zh ? "正在加载提醒历史" : "Loading alert history"} />
      ) : events.length === 0 ? (
        <p>{zh ? "暂无提醒。" : "No alerts yet."}</p>
      ) : (
        <table className="w-full text-left tabular-nums [&_td]:py-2 [&_td]:pr-3 [&_td]:wrap-anywhere [&_td:last-child]:pr-0 [&_th]:py-2 [&_th]:pr-3 [&_th]:font-medium [&_th]:text-[#62646d] dark:[&_th]:text-[#b3b5bf] [&_th:first-child]:w-[33%] [&_th:last-child]:pr-0 [&_tr]:border-b [&_tr]:border-[#1518291a] dark:[&_tr]:border-[#ffffff1a]">
          <thead>
            <tr>
              <th>{zh ? "时间" : "Time"}</th>
              <th>{zh ? "类型" : "Type"}</th>
              <th>{zh ? "阈值" : "Threshold"}</th>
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
                  <td>{alertLabels[event.type]?.[zh ? 1 : 0] ?? event.type}</td>
                  <td>{alertValue(event.type, event.threshold, zh)}</td>
                  <td>{alertValue(event.type, event.value, zh)}</td>
                  <td>{event.read ? (zh ? "已读" : "Read") : zh ? "未读" : "Unread"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {confirmClear && confirmClear === eventAccount && (
        <dialog
          className="m-auto rounded-lg bg-[#f5f6f8] p-5 text-inherit backdrop:bg-black/30 dark:bg-[#202127] [&_p]:mb-4"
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
