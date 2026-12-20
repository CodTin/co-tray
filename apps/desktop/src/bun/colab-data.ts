import { CodedError, causeCode, credentialErrorCode, errorText, type ErrorCode } from "../errors"
import type { RuntimeSpec, Session } from "../rpc"
import { assignmentCount, finiteMetric } from "./metrics"
import { enrichSessions } from "./session-metadata"

type Assignment = { endpoint: string; accelerator: string; variant: number }
type RuntimeEvidence = {
  name: string
  endpoint?: string
  runtimeSpec?: RuntimeSpec
  runtimeVersion?: string
}

const publicApi = "https://colaboratory.googleapis.com/v1beta"

function runtimeName(value: unknown): string | undefined {
  return typeof value === "string" && /^runtimes\/[A-Za-z0-9._-]+$/.test(value) ? value : undefined
}

function safeMetadataString(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    !/[\s?#'"`]|:\/\//.test(value)
    ? value
    : undefined
}

function runtimeSpec(value: unknown): RuntimeSpec | undefined {
  if (!value || typeof value !== "object") return undefined
  const item = value as Record<string, unknown>
  if (
    !safeMetadataString(item.variant) ||
    !safeMetadataString(item.accelerator) ||
    !safeMetadataString(item.shape)
  )
    return undefined
  return {
    variant: item.variant as string,
    accelerator: item.accelerator as string,
    shape: item.shape as string,
  }
}

function runtimeEvidence(value: unknown): RuntimeEvidence | undefined {
  if (!value || typeof value !== "object") return undefined
  const item = value as Record<string, unknown>
  const name = runtimeName(item.name)
  const connectionInfo =
    item.connectionInfo && typeof item.connectionInfo === "object"
      ? (item.connectionInfo as Record<string, unknown>)
      : undefined
  const endpoint = safeMetadataString(connectionInfo?.endpoint)
    ? safeMetadataString(connectionInfo?.endpoint)
    : undefined
  if (!name) return undefined
  const spec = runtimeSpec(item.runtimeSpec)
  const version = safeMetadataString(item.version)
  return {
    name,
    ...(endpoint ? { endpoint } : {}),
    ...(spec ? { runtimeSpec: spec } : {}),
    ...(version ? { runtimeVersion: version } : {}),
  }
}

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
  async function queryAt(endpoint: string) {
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
        response = await fetch(endpoint, {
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
  const query = (path: string) =>
    queryAt(`https://colab.research.google.com/tun/m/${path}?authuser=0`)
  const publicQuery = (path: string) => queryAt(`${publicApi}/${path}`)

  async function verifiedRuntimes(assignments: Assignment[]) {
    if (!assignments.length) return new Map<string, RuntimeEvidence>()
    let listed: unknown
    try {
      listed = await publicQuery("runtimes")
    } catch {
      return undefined
    }
    if (
      !listed ||
      typeof listed !== "object" ||
      !Array.isArray((listed as { runtimes?: unknown }).runtimes)
    )
      return undefined
    const values = (listed as { runtimes: unknown[] }).runtimes
    const candidates = values
      .map(runtimeEvidence)
      .filter((value): value is RuntimeEvidence => !!value)
    const checked: RuntimeEvidence[] = []
    for (const candidate of candidates) {
      try {
        const fetched = runtimeEvidence(await publicQuery(candidate.name))
        if (
          fetched &&
          fetched.name === candidate.name &&
          (!candidate.endpoint || fetched.endpoint === candidate.endpoint)
        )
          checked.push(fetched)
      } catch {}
    }
    const byEndpoint = new Map<string, RuntimeEvidence>()
    for (const candidate of checked) {
      if (!candidate.endpoint) continue
      if (checked.filter((item) => item.endpoint === candidate.endpoint).length !== 1) continue
      if (assignments.some((item) => item.endpoint === candidate.endpoint))
        byEndpoint.set(candidate.endpoint, candidate)
    }
    return byEndpoint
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
        const pageIncomplete =
          body &&
          typeof body === "object" &&
          typeof (body as { nextPageToken?: unknown }).nextPageToken === "string" &&
          Boolean((body as { nextPageToken: string }).nextPageToken)
        const assignments = Array.isArray(body?.assignments)
          ? body.assignments
          : body?.assignments !== null &&
              typeof body?.assignments === "object" &&
              Object.keys(body.assignments).length === 0
            ? []
            : null
        if (!assignments) throw new CodedError("colabInvalid", "Invalid Colab response")
        const sessions: Session[] = assignments.map((item: Assignment) => {
          if (
            !item ||
            !safeMetadataString(item.endpoint) ||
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
        const runtimes = await verifiedRuntimes(assignments)
        if (runtimes) {
          for (const session of sessions) {
            const runtime = runtimes.get(session.endpoint)
            if (!runtime) {
              session.runtimeMapping = "unverified"
              continue
            }
            session.runtimeId = runtime.name
            session.runtimeMapping = "verified"
            if (runtime.runtimeSpec) session.runtimeSpec = runtime.runtimeSpec
            if (runtime.runtimeVersion) session.runtimeVersion = runtime.runtimeVersion
          }
        }
        return {
          sessions: enrichSessions(sessions),
          complete: !pageIncomplete,
        }
      } catch (error) {
        const errorCode = credentialErrorCode(error)
        return { error: failure(error, "sessions"), ...(errorCode ? { errorCode } : {}) }
      }
    },
  }
}
