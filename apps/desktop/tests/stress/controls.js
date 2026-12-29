import "tailwindcss/index.css"

const cases = {
  demo: "Demo data",
  worst: "Worst case",
  large: "Large CU",
  empty: "Empty",
  one: "One",
  huge: "1,000 rows",
  loading: "Loading",
  offline: "Offline",
  partial: "Partial",
  stale: "Stale",
  expired: "Expired",
  setup: "Setup",
}
const url = new URL(location.href)
const frame = document.querySelector("iframe")
const output = document.querySelector("output")
const zoom = document.querySelector("#zoom")
function update() {
  const big = url.searchParams.get("zoom") === "200"
  document.body.dataset.zoom = String(big)
  zoom.textContent = big ? "100%" : "200%"
  history.replaceState(null, "", url)
}
function select(key) {
  url.searchParams.set("data", key)
  update()
  for (const button of document.querySelectorAll("nav button"))
    button.setAttribute("aria-pressed", String(button.dataset.key === key))
  output.textContent = "320 × 200 · Simulated RPC"
  frame.src = "/?data=" + key
}
for (const [key, label] of Object.entries(cases)) {
  const button = document.createElement("button")
  button.className =
    "cursor-pointer rounded-[10px] bg-transparent px-[10px] py-[7px] font-sans text-xs text-[#384050] hover:bg-[#ffffffaa] aria-pressed:bg-white aria-pressed:shadow-[0_1px_4px_#0002]"
  button.textContent = label
  button.dataset.key = key
  button.onclick = () => select(key)
  document.querySelector("nav").append(button)
}
zoom.onclick = () => {
  url.searchParams.set("zoom", document.body.dataset.zoom === "true" ? "100" : "200")
  update()
}
document.querySelector("#reset").onclick = () => select(url.searchParams.get("data"))
window.addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow || e.origin !== location.origin) return
  if (e.data === "Open Dashboard") output.textContent = "RPC received · " + e.data
  if (Number.isFinite(e.data?.height)) {
    const height = Math.min(380, Math.max(120, e.data.height))
    frame.parentElement.style.height = height + "px"
    output.textContent = "320 × " + height + " · Simulated RPC"
  }
})
const requested = url.searchParams.get("data")
select(Object.hasOwn(cases, requested) ? requested : "demo")
