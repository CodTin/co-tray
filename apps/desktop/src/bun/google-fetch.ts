import { systemProxy } from "./macos-proxy"

export function fetchGoogle(url: string, init: RequestInit) {
  const { HTTPS_PROXY, https_proxy, ALL_PROXY, all_proxy } = process.env
  if (HTTPS_PROXY || https_proxy || ALL_PROXY || all_proxy) return fetch(url, init)
  const proxy = systemProxy(url)
  return fetch(url, proxy ? { ...init, proxy } : init)
}
