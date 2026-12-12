export type Tier = "Free" | "Pro" | "Pro+";

export type Authorization =
  | "unconfigured"
  | "ready"
  | "pending"
  | "denied"
  | "cancelled"
  | "timeout"
  | "forbidden"
  | "permission"
  | "exchange"
  | "keychain"
  | "storage"
  | "cleanup"
  | "failed"
  | "connected";
