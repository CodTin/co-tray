import type { Electroview } from "electrobun/view"
import { useEffect, useState } from "react"

import type { ErrorCode } from "../errors"
import { type DesktopRPC, type ResourceSpec, type RuntimeSpecsResult } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"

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
    <p data-resource-inventory-note className="text-sm text-[#62646d] dark:text-[#b3b5bf]">
      {t("runtimeInventoryNote")}
    </p>
  )
  const withInventoryNote = (content: React.ReactNode) => (
    <div className="grid gap-4">
      {content}
      {inventoryNote}
    </div>
  )

  if (!signedIn || typeof runtimeSpecs !== "function")
    return withInventoryNote(<p>{t("comingSoon")}</p>)
  if (resourceState === null) return withInventoryNote(<output>{t("loadingRuntimeSpecs")}</output>)
  if (resourceState.error || resourceState.errorCode)
    return withInventoryNote(
      <p>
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
          <section
            key={category}
            aria-label={categoryAriaLabel(category)}
            className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
          >
            <h2 className="mb-2 text-lg font-semibold">{categoryLabel(category)}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr>
                    <th className="p-2">{t("model")}</th>
                    <th className="p-2">{t("shape")}</th>
                    <th className="p-2">{t("eligibility")}</th>
                  </tr>
                </thead>
                <tbody>
                  {specs.map((spec, index) => {
                    const eligibility = resourceEligibility(spec)
                    const model =
                      category === "CPU" && spec.accelerator === "NONE"
                        ? t("cpu")
                        : spec.accelerator
                    return (
                      <tr
                        key={`${spec.variant}:${spec.accelerator}:${spec.shape}:${index}`}
                        data-resource-row
                        data-eligibility={eligibility}
                      >
                        <td className="p-2">{model}</td>
                        <td className="p-2">{resourceShape(spec, t)}</td>
                        <td className="p-2">
                          {t(
                            eligibility === "eligible"
                              ? "eligible"
                              : eligibility === "ineligible"
                                ? "ineligible"
                                : "unknown",
                          )}
                          {spec.eligibilityConflict && (
                            <small className="ml-2" data-eligibility-conflict>
                              {t("eligibilityConflict")}
                            </small>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </>,
  )
}
