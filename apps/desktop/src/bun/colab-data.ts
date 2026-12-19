import { CodedError, causeCode, credentialErrorCode, errorText, type ErrorCode } from "../errors"
import { assignmentCount, finiteMetric } from "./metrics"
import { enrichSessions } from "./session-metadata"

type Assignment = { endpoint: string; accelerator: string; variant: number }

function failureCode(error: unknown): ErrorCode {
  const code = causeCode(error)
  const credentialCode = credentialErrorCode(error)
  if (credentialCode) return credentialCode
  if (code === "colabNetwork") return "balanceNetwork"
  if (code === "colabInvalid") return "balanceInvalid"
  if (code === "colabHttp") return "balanceHttp"
  if (error instanceof Error && error.name === "TimeoutError") return "balanceTimeout"
  return "balanceFailed"
}
function failure(error: unknown, item: string) {
  const code = failureCode(error)
  if (item === "balance")
    return errorText(code, false, error instanceof CodedError ? error.status : undefined)
  if (code === "balanceNetwork") return "Unable to contact Colab for sessions. Check your network."
  if (code === "balanceInvalid") return "Unable to read sessions: invalid server response."
  if (code === "balanceTimeout") return "Sessions request timed out."
  if (code === "balanceHttp" && error instanceof CodedError)
    return `Sessions request failed (Colab API HTTP ${error.status}).`
  if (code === "balanceFailed") return "Unable to read sessions."
  return errorText(code)
}

export function createColabData(getToken: () => Promise<string>, timeout = 10000) {
  const shutdown = new AbortController()
  async function query(path: string) {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)])
    {
      signal.throwIfAborted()
      const token = await Promise.race([
        getToken(),
        new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        ),
      ])
      signal.throwIfAborted()
      let response: Response
      try {
        response = await fetch(`https://colab.research.google.com/tun/m/${path}?authuser=0`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
          signal,
        })
      } catch {
        signal.throwIfAborted()
        throw new CodedError("colabNetwork", "Colab network error")
      }
      if (response.status === 401) throw new CodedError("signInRequired", "Sign in required")
      if (!response.ok)
        throw new CodedError("colabHttp", `Colab API HTTP ${response.status}`, response.status)
      const text = await response.text()
      signal.throwIfAborted()
      try {
        return JSON.parse(text.replace(/^\)\]\}'\n/, "")) as unknown
      } catch {
        throw new CodedError("colabInvalid", "Invalid Colab response")
      }
    }
  }
  return {
    stop: () => shutdown.abort(),
    async balance() {
      try {
        const body = (await query("ccu-info")) as {
          currentBalance?: unknown
          consumptionRateHourly?: unknown
          assignmentsCount?: unknown
        } | null
        const balance = finiteMetric(body?.currentBalance)
        const rate = finiteMetric(body?.consumptionRateHourly)
        const count = assignmentCount(body?.assignmentsCount)
        return {
          ...(balance !== undefined ? { balance } : {}),
          ...(rate !== undefined ? { rate } : {}),
          ...(count !== undefined ? { assignmentsCount: count } : {}),
        }
      } catch (error) {
        const errorCode = failureCode(error)
        return {
          error: failure(error, "balance"),
          errorCode,
          ...(error instanceof CodedError && error.status !== undefined
            ? { httpStatus: error.status }
            : {}),
          ...(errorCode === "signInRequired" || errorCode === "permissionDenied"
            ? { authState: "required" as const }
            : {}),
        }
      }
    },
    async sessions(names: Record<string, string> = {}) {
      try {
        const body = (await query("assignments")) as { assignments?: unknown } | null
        if (!body || !Array.isArray(body.assignments))
          throw new CodedError("colabInvalid", "Invalid Colab response")
        const sessions = body.assignments.map((item: Assignment) => {
          if (
            !item ||
            typeof item.endpoint !== "string" ||
            !item.endpoint ||
            typeof item.accelerator !== "string" ||
            ![0, 1, 2].includes(item.variant)
          )
            throw new CodedError("colabInvalid", "Invalid Colab response")
          return {
            endpoint: item.endpoint,
            name: names[item.endpoint] ?? "?",
            hardware:
              item.variant === 2
                ? `TPU ${item.accelerator}`
                : item.variant === 0
                  ? "CPU"
                  : item.accelerator,
          }
        })
        return {
          sessions: enrichSessions(sessions),
          complete: false,
        }
      } catch (error) {
        const errorCode = credentialErrorCode(error)
        return { error: failure(error, "sessions"), ...(errorCode ? { errorCode } : {}) }
      }
    },
  }
}
