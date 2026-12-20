import { expect, test } from "vite-plus/test"

import {
  parseSubscriptionTier,
  subscriptionTierLabels,
} from "../../../src/renderer/subscription-tier"

test("maps wire subscription tiers and legacy aliases to stable tiers", () => {
  expect(parseSubscriptionTier("SUBSCRIPTION_TIER_FREE")).toBe("free")
  expect(parseSubscriptionTier("PRO")).toBe("pro")
  expect(parseSubscriptionTier("proPlus")).toBe("proPlus")
  expect(subscriptionTierLabels.proPlus).toBe("Pro+")
})

test("keeps unknown subscription tiers unresolved", () => {
  expect(parseSubscriptionTier("SUBSCRIPTION_TIER_ENTERPRISE")).toBeNull()
  expect(parseSubscriptionTier(null)).toBeNull()
})
