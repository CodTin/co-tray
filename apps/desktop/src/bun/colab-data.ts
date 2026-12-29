import { CodedError, causeCode, credentialErrorCode, errorText, type ErrorCode } from "../errors"
import type { ResourceSpec, RuntimeSpec, RuntimeSpecsResult, Session } from "../rpc"
import { fetchGoogle } from "./google-fetch"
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

function resourceSpec(value: unknown): ResourceSpec | undefined {
  if (!value || typeof value !== "object") return undefined
  const item = value as Record<string, unknown>
  const key = item.key && typeof item.key === "object" ? item.key : item
  const spec = runtimeSpec(key)
  if (!spec) return undefined
  return {
    ...spec,
    ...(typeof item.eligible === "boolean" ? { eligible: item.eligible } : {}),
  }
}

type EligibilityEvidence = "eligible" | "ineligible"

function normalizedVariant(value: string) {
  const variant = value.trim().toUpperCase()
  if (variant === "GPU" || variant.endsWith("_GPU")) return "VARIANT_GPU"
  if (variant === "TPU" || variant.endsWith("_TPU")) return "VARIANT_TPU"
  if (variant === "CPU" || variant.endsWith("_CPU")) return "VARIANT_CPU"
  return variant
}

function eligibilityKey(variant: string, accelerator: string) {
  return `${normalizedVariant(variant)}:${accelerator.trim().toUpperCase()}`
}

function ccuEligibilityEvidence(value: unknown) {
  const evidence = new Map<string, Set<EligibilityEvidence>>()
  if (!value || typeof value !== "object") return evidence
  const body = value as Record<string, unknown>
  const add = (field: string, variant: string, status: EligibilityEvidence) => {
    const values = body[field]
    if (!Array.isArray(values)) return
    for (const value of values) {
      const item =
        typeof value === "string"
          ? value
          : value && typeof value === "object"
            ? (value as Record<string, unknown>)
            : undefined
      const model =
        typeof item === "string" ? item : (item?.accelerator ?? item?.model ?? item?.name)
      const modelName = safeMetadataString(model)
      if (!modelName) continue
      const itemVariant =
        typeof item === "object" && item !== null && safeMetadataString(item.variant)
          ? (item.variant as string)
          : variant
      const key = eligibilityKey(itemVariant, modelName)
      const statuses = evidence.get(key) ?? new Set<EligibilityEvidence>()
      statuses.add(status)
      evidence.set(key, statuses)
    }
  }
  add("eligibleGpus", "VARIANT_GPU", "eligible")
  add("ineligibleGpus", "VARIANT_GPU", "ineligible")
  add("eligibleTpus", "VARIANT_TPU", "eligible")
  add("ineligibleTpus", "VARIANT_TPU", "ineligible")
  return evidence
}

function mergeEligibilityEvidence(
  specs: ResourceSpec[],
  evidence: Map<string, Set<EligibilityEvidence>>,
) {
  return specs.map((spec) => {
    const statuses = evidence.get(eligibilityKey(spec.variant, spec.accelerator))
    if (!statuses || statuses.size === 0) return spec
    if (spec.eligible !== undefined) {
      const expected: EligibilityEvidence = spec.eligible ? "eligible" : "ineligible"
      return statuses.size === 1 && statuses.has(expected)
        ? spec
        : (({ eligible: _eligible, ...unknown }) => ({
            ...unknown,
            eligibilityConflict: true,
          }))(spec)
    }
    if (statuses.size > 1) return { ...spec, eligibilityConflict: true }
    return spec
  })
}

type FailureScope = "balance" | "runtimeSpecs"
const scopedFailureCodes = {
  balance: {
    network: "balanceNetwork",
    invalid: "balanceInvalid",
    http: "balanceHttp",
    timeout: "balanceTimeout",
    failed: "balanceFailed",
  },
  runtimeSpecs: {
    network: "runtimeSpecsNetwork",
    invalid: "runtimeSpecsInvalid",
    http: "runtimeSpecsHttp",
    timeout: "runtimeSpecsTimeout",
    failed: "runtimeSpecsFailed",
  },
} as const satisfies Record<FailureScope, Record<string, ErrorCode>>

function failureCode(error: unknown, scope: FailureScope = "balance"): ErrorCode {
  const code = causeCode(error)
  const credentialCode = credentialErrorCode(error)
  if (credentialCode) return credentialCode
  const codes = scopedFailureCodes[scope]
  if (code === "colabNetwork") return codes.network
  if (code === "colabInvalid") return codes.invalid
  if (code === "colabHttp") return codes.http
  if (error instanceof Error && error.name === "TimeoutError") return codes.timeout
  return codes.failed
}
function failure(error: unknown, item: string) {
  if (item === "runtimeSpecs") {
    const code = failureCode(error, "runtimeSpecs")
    return errorText(code, false, error instanceof CodedError ? error.status : undefined)
  }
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
        response = await fetchGoogle(endpoint, {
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
    async runtimeSpecs(): Promise<RuntimeSpecsResult> {
      try {
        const body = await publicQuery("runtimespecs")
        if (!body || typeof body !== "object")
          throw new CodedError("colabInvalid", "Invalid Colab response")
        if (!("runtimeSpecs" in body)) return { listed: false, specs: [] }
        const values = (body as { runtimeSpecs?: unknown }).runtimeSpecs
        if (!Array.isArray(values)) throw new CodedError("colabInvalid", "Invalid Colab response")
        const parsed = values.map(resourceSpec)
        if (parsed.some((value) => value === undefined))
          throw new CodedError("colabInvalid", "Invalid Colab response")
        const specs = parsed as ResourceSpec[]
        if (specs.length > 0) {
          try {
            const ccu = await query("ccu-info")
            return {
              listed: true,
              specs: mergeEligibilityEvidence(specs, ccuEligibilityEvidence(ccu)),
            }
          } catch {}
        }
        return { listed: true, specs }
      } catch (error) {
        const errorCode = failureCode(error, "runtimeSpecs")
        return {
          listed: false,
          specs: [],
          error: failure(error, "runtimeSpecs"),
          errorCode,
          ...(error instanceof CodedError && error.status !== undefined
            ? { httpStatus: error.status }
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
