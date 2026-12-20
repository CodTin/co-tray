export type SubscriptionTier = "free" | "pro" | "proPlus"

export const subscriptionTierLabels: Readonly<Record<SubscriptionTier, string>> = {
  free: "Free",
  pro: "Pro",
  proPlus: "Pro+",
}

const subscriptionTierValues = {
  SUBSCRIPTION_TIER_FREE: "free",
  FREE: "free",
  free: "free",
  Free: "free",
  SUBSCRIPTION_TIER_PRO: "pro",
  PRO: "pro",
  pro: "pro",
  Pro: "pro",
  SUBSCRIPTION_TIER_PRO_PLUS: "proPlus",
  PRO_PLUS: "proPlus",
  proPlus: "proPlus",
  "Pro+": "proPlus",
} as const satisfies Record<string, SubscriptionTier>

export function parseSubscriptionTier(value: unknown): SubscriptionTier | null {
  if (typeof value !== "string" || !Object.hasOwn(subscriptionTierValues, value)) return null
  return subscriptionTierValues[value as keyof typeof subscriptionTierValues]
}
