import type { DesktopRPC, Session } from "../../src/rpc"

type Snapshot = DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]
const scenario = new URLSearchParams(location.search).get("data")
const start = Date.now()
const elapsed = (seconds: number) => new Date(start - seconds * 1000).toISOString()
const demo = ["llama-finetune", "image-encoder", "eval-batch", "prepare-data"].map((name, i) => ({
  name,
  endpoint: "runtime-" + (8041 + i),
  hardware: ["A100", "L4", "T4", "CPU"][i]!,
  createdAt: elapsed(11200 - 3400 * i),
}))
const worst: Session[] = [
  ...["final-v12", "final-v13"].map((suffix, i) => ({
    name: "multilingual-transformer-inference-benchmark-" + suffix,
    endpoint: "gpu-us-central1-" + (1234 + i) + "-train01",
    hardware: "NVIDIA A100-SXM4-80GB",
    createdAt: elapsed(36001 - i),
    estimated: true,
  })),
  {
    name: "👩🏽‍💻 中文模型训练与验证实验",
    endpoint: "tpu-4c7a0271-1a0b-46fa",
    hardware: "TPU v5e-8",
    createdAt: elapsed(6000),
  },
  { name: "J", endpoint: "cpu-eu-141", hardware: "CPU", createdAt: elapsed(5900) },
  { name: "   ", endpoint: "gpu-local-004", hardware: "T4", createdAt: elapsed(5200) },
  ...["Đặng Thị Ngọc Hân", "نور الهدى", "X & Y <b>", "train\nrun", "?", "?"].map((name, i) => ({
    name,
    endpoint: "runtime-" + i,
    hardware: i === 0 ? "" : "L4",
    createdAt: elapsed(4000 - i),
  })),
  { name: "Clock skew", endpoint: "gpu-clock", hardware: "T4", createdAt: elapsed(-600) },
  { name: "Unknown", endpoint: "gpu-alt", hardware: "L4" },
]
const permission = "Sign in again and select the Colab access permission on Google."
const signed = scenario !== "setup"
function snapshot(): Snapshot {
  const mode = scenario
  const at = mode === "stale" || mode === "expired" ? start - 86400000 : Date.now()
  const rows =
    mode === "huge"
      ? Array.from({ length: 1000 }, (_, i) => ({
          ...demo[i % 4]!,
          endpoint: "us-central1-batch-" + i,
          name: "batch-" + i,
        }))
      : mode === "worst" || mode === "large"
        ? worst
        : mode === "one"
          ? demo.slice(0, 1)
          : mode === "empty"
            ? []
            : demo
  const amount =
    mode === "large"
      ? 12345678.9
      : mode === "worst"
        ? 9999.99
        : mode === "empty"
          ? 0
          : mode === "one"
            ? 0.1 + 0.2
            : 128.6
  const updatedAt = new Date(at).toISOString()
  const balance = {
    balance: amount,
    updatedAt,
    ...(mode !== "worst" && {
      rate: mode === "empty" ? 0 : 1.27,
      rateUpdatedAt: updatedAt,
      assignmentsCount: mode === "empty" ? 0 : mode === "one" ? 1 : 4,
      assignmentsUpdatedAt: updatedAt,
    }),
  }
  const sessions = {
    sessions: rows.map((row) =>
      at < start && row.createdAt
        ? { ...row, createdAt: new Date(Date.parse(row.createdAt) - 86400000).toISOString() }
        : row,
    ),
    updatedAt: at,
  }
  const offline = "Unable to contact Colab for balance. Check your network."
  const failed = "Unable to contact Colab for sessions. Check your network."
  if (!signed)
    return {
      balance: { authState: "signedOut" },
      sessions: { error: "Sign in required. Please sign in again." },
    }
  if (mode === "offline") return { balance: { error: offline }, sessions: { error: failed } }
  if (mode === "partial") return { balance, sessions: { error: failed } }
  if (mode === "expired")
    return { balance: { ...balance, error: permission, errorCode: "permissionDenied" }, sessions }
  if (mode === "stale")
    return {
      balance: { ...balance, error: offline },
      sessions: { ...sessions, error: failed },
    }
  return { balance, sessions }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
function signal(message: string) {
  window.parent.postMessage(message, location.origin)
}
export class Electroview {
  static defineRPC() {
    return {
      send: {
        ready: () => {},
        panelHeight: (height: number) => window.parent.postMessage({ height }, location.origin),
      },
      request: {
        oauthSignedIn: async () => signed,
        platform: async () => "darwin",
        smoke: async () => false,
        refreshPanel: async () => {
          if (scenario === "loading") await pause(5000)
          return snapshot()
        },
        openDashboard: () => signal("Open Dashboard"),
      },
    }
  }
}
