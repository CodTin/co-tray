import { vi } from "vite-plus/test";

import type { Authorization } from "../../shared/accounts.ts";
import type { AccountSummary } from "../../shared/overview.ts";
import { defaults } from "../../shared/preferences.ts";
import { installDesktopHost } from "./desktopHost.ts";

// Electroview registers its receiver once per window, not per render.
const bridge = {};

export function desktop(
  accounts: Array<AccountSummary>,
  preferences = defaults,
  authorization?: Authorization,
) {
  installDesktopHost({ accounts, preferences, authorization }, bridge, vi.stubGlobal);
}
