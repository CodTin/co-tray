import type { Electroview } from "electrobun/view"
import { useEffect, useState } from "react"

import type { ErrorCode } from "../errors"
import { type DesktopRPC, type ResourceSpec, type RuntimeSpecsResult } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { DesktopIcon } from "./desktop-icon"

import "./dashboard-resources.css"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type ResourceCategory = "CPU" | "GPU" | "TPU" | "Other"

type LoadedResources = {
  key: string
  result: RuntimeSpecsResult
}

export type ResourcesPageProps = {
  rpc: RPC
  active: boolean
  signedIn: boolean
  accountGeneration: number
  refreshKey: number
  zh: boolean
  displayError: (message?: string, code?: ErrorCode, status?: number) => string
}

function resourceCategory(spec: ResourceSpec): ResourceCategory {
  switch (spec.variant) {
    case "VARIANT_CPU":
      return "CPU"
    case "VARIANT_GPU":
      return "GPU"
    case "VARIANT_TPU":
      return "TPU"
    default:
      return "Other"
  }
}

function resourceEligibility(spec: ResourceSpec): "eligible" | "ineligible" | "unknown" {
  if (spec.eligible === true) return "eligible"
  if (spec.eligible === false) return "ineligible"
  return "unknown"
}

function resourceShape(spec: ResourceSpec, t: (key: TranslationKey) => string) {
  if (spec.shape === "SHAPE_STANDARD") return t("standard")
  if (spec.shape === "SHAPE_HIGHMEM") return t("highMemory")
  return spec.shape
}

export function ResourcesPage({
  rpc,
  active,
  signedIn,
  accountGeneration,
  refreshKey,
  zh,
  displayError,
}: ResourcesPageProps) {
  const t = (key: TranslationKey) => translateDashboard(key, zh)
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState<LoadedResources | null>(null)
  const runtimeSpecs = rpc.request.runtimeSpecs
  const requestKey =
    signedIn && typeof runtimeSpecs === "function"
      ? `${accountGeneration}:${refreshKey}:${retry}`
      : null

  useEffect(() => {
    if (!active || !requestKey || typeof runtimeSpecs !== "function") return
    let current = true
    void runtimeSpecs().then(
      (result) => {
        if (current) setLoaded({ key: requestKey, result })
      },
      () => {
        if (current)
          setLoaded({
            key: requestKey,
            result: { listed: false, specs: [], errorCode: "runtimeSpecsFailed" },
          })
      },
    )
    return () => {
      current = false
    }
  }, [active, requestKey, runtimeSpecs])

  const resourceState = requestKey && loaded?.key === requestKey ? loaded.result : null
  const inventoryNote = (
    <p data-resource-inventory-note>
      <DesktopIcon name="about" size={15} />
      {t("runtimeInventoryNote")}
    </p>
  )
  const withInventoryNote = (content: React.ReactNode) => (
    <div className="resources">
      {inventoryNote}
      {content}
    </div>
  )

  if (!signedIn || typeof runtimeSpecs !== "function")
    return withInventoryNote(<p>{t("comingSoon")}</p>)
  if (resourceState === null) return withInventoryNote(<output>{t("loadingRuntimeSpecs")}</output>)
  if (resourceState.error || resourceState.errorCode)
    return withInventoryNote(
      <p role="alert">
        {displayError(resourceState.error, resourceState.errorCode, resourceState.httpStatus) ||
          t("runtimeSpecsFailed")}{" "}
        <button onClick={() => setRetry((value) => value + 1)}>{t("retry")}</button>
      </p>,
    )
  if (!resourceState.listed) return withInventoryNote(<p>{t("runtimeSpecsNotListed")}</p>)
  if (resourceState.specs.length === 0) return withInventoryNote(<p>{t("noRuntimeSpecs")}</p>)

  const groups: Record<ResourceCategory, ResourceSpec[]> = {
    CPU: [],
    GPU: [],
    TPU: [],
    Other: [],
  }
  resourceState.specs.forEach((spec) => groups[resourceCategory(spec)].push(spec))
  const categoryLabel = (category: ResourceCategory) =>
    t(
      category === "CPU"
        ? "cpu"
        : category === "GPU"
          ? "gpu"
          : category === "TPU"
            ? "tpu"
            : "other",
    )
  const categoryAriaLabel = (category: ResourceCategory) =>
    t(
      category === "CPU"
        ? "cpuResources"
        : category === "GPU"
          ? "gpuResources"
          : category === "TPU"
            ? "tpuResources"
            : "otherResources",
    )

  return withInventoryNote(
    <>
      {(Object.keys(groups) as ResourceCategory[]).map((category) => {
        const specs = groups[category]
        if (!specs.length) return null
        return (
          <ResourceGroup
            key={category}
            title={categoryLabel(category)}
            label={categoryAriaLabel(category)}
            specs={specs}
            zh={zh}
          />
        )
      })}
    </>,
  )
}

const resourceColumns = ["model", "shape", "eligibility"] as const
type ResourceColumn = (typeof resourceColumns)[number]

function ResourceGroup({
  title,
  label,
  specs,
  zh,
}: {
  title: string
  label: string
  specs: ResourceSpec[]
  zh: boolean
}) {
  const t = (key: TranslationKey) => translateDashboard(key, zh)
  const [sort, setSort] = useState<{ key: ResourceColumn; ascending: boolean } | null>(null)
  const rows = specs.map((spec) => {
    const eligibility = resourceEligibility(spec)
    return {
      spec,
      model:
        spec.variant === "VARIANT_CPU" && spec.accelerator === "NONE" ? t("cpu") : spec.accelerator,
      shape: resourceShape(spec, t),
      eligibility: t(eligibility),
      state: eligibility,
    }
  })
  if (sort)
    rows.sort(
      (a, b) =>
        (sort.ascending ? 1 : -1) *
        a[sort.key].localeCompare(b[sort.key], zh ? "zh-CN" : "en", { numeric: true }),
    )
  return (
    <section className="surface resource-group" aria-label={label}>
      <h2>
        {title}
        <span>{specs.length}</span>
      </h2>
      <table aria-label={label}>
        <thead>
          <tr>
            {resourceColumns.map((key) => (
              <th
                key={key}
                scope="col"
                aria-sort={
                  sort?.key === key ? (sort.ascending ? "ascending" : "descending") : undefined
                }
              >
                <button
                  onClick={() => setSort({ key, ascending: sort?.key !== key || !sort.ascending })}
                >
                  {t(key)}
                  <DesktopIcon name="chevron" size={13} />
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ spec, model, shape, eligibility, state }, index) => (
            <tr
              key={`${spec.variant}:${spec.accelerator}:${spec.shape}:${index}`}
              data-resource-row
              data-eligibility={state}
            >
              <td>{model}</td>
              <td>{shape}</td>
              <td>
                <span className="eligibility">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="8" cy="8" r="6.5" />
                    <path
                      d={
                        state === "eligible"
                          ? "m5 8 2 2 4-4"
                          : state === "ineligible"
                            ? "M5.5 8h5"
                            : "M6.2 6.1a1.8 1.8 0 1 1 2.4 1.7Q8 8 8 9m0 2v.1"
                      }
                    />
                  </svg>
                  {eligibility}
                </span>
                {spec.eligibilityConflict && (
                  <small data-eligibility-conflict>{t("eligibilityConflict")}</small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
