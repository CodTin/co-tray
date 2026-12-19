import { assignmentCount, finiteMetric } from "./metrics"
import { enrichSessions } from "./session-metadata"

type Assignment = { endpoint: string; accelerator: string; variant: number }

function failure(error: unknown, item: string) {
  if (error instanceof Error && error.message === "Colab permission not granted")
    return "Sign in again and select the Colab and email permissions on Google."
  if (error instanceof Error && error.message === "Unable to contact the OAuth server")
    return "Unable to contact the OAuth server. Check your connection and retry."
  if (error instanceof Error && error.message === "Unable to access Keychain")
    return "Unable to access Keychain. Check Keychain access and retry."
  if (error instanceof Error && error.message === "Sign in required")
    return "Sign in required. Please sign in again."
  if (error instanceof Error && error.name === "TimeoutError")
    return `${item === "balance" ? "Balance" : "Sessions"} request timed out.`
  if (error instanceof Error && /^Colab API HTTP \d{3}$/.test(error.message))
    return `${item === "balance" ? "Balance" : "Sessions"} request failed (${error.message}).`
  if (error instanceof Error && error.message === "Invalid Colab response")
    return `Unable to read ${item}: invalid server response.`
  if (error instanceof Error && error.message === "Colab network error")
    return `Unable to contact Colab for ${item}. Check your network.`
  return `Unable to read ${item}.`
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
        throw new Error("Colab network error")
      }
      if (response.status === 401) throw new Error("Sign in required")
      if (!response.ok) throw new Error(`Colab API HTTP ${response.status}`)
      const text = await response.text()
      signal.throwIfAborted()
      try {
        return JSON.parse(text.replace(/^\)\]\}'\n/, "")) as unknown
      } catch {
        throw new Error("Invalid Colab response")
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
        return {
          error: failure(error, "balance"),
          ...(error instanceof Error &&
          (error.message === "Sign in required" || error.message === "Colab permission not granted")
            ? { authState: "required" as const }
            : {}),
        }
      }
    },
    async sessions(names: Record<string, string> = {}) {
      try {
        const body = (await query("assignments")) as { assignments?: unknown } | null
        if (!body || !Array.isArray(body.assignments)) throw new Error("Invalid Colab response")
        const sessions = body.assignments.map((item: Assignment) => {
          if (
            !item ||
            typeof item.endpoint !== "string" ||
            !item.endpoint ||
            typeof item.accelerator !== "string" ||
            ![0, 1, 2].includes(item.variant)
          )
            throw new Error("Invalid Colab response")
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
        return { error: failure(error, "sessions") }
      }
    },
  }
}
