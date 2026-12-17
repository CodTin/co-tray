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
  document.body.classList.toggle("zoom", big)
  zoom.textContent = big ? "100%" : "200%"
  history.replaceState(null, "", url)
}
function select(key) {
  url.searchParams.set("data", key)
  update()
  for (const button of document.querySelectorAll("nav button"))
    button.setAttribute("aria-pressed", String(button.dataset.key === key))
  output.textContent = "320 × 510 · Simulated RPC"
  frame.src = "/?data=" + key
}
for (const [key, label] of Object.entries(cases)) {
  const button = document.createElement("button")
  button.textContent = label
  button.dataset.key = key
  button.onclick = () => select(key)
  document.querySelector("nav").append(button)
}
zoom.onclick = () => {
  url.searchParams.set("zoom", document.body.classList.contains("zoom") ? "100" : "200")
  update()
}
document.querySelector("#reset").onclick = () => select(url.searchParams.get("data"))
window.addEventListener("message", (e) => {
  if (
    e.source === frame.contentWindow &&
    e.origin === location.origin &&
    ["Open Dashboard", "Quit"].includes(e.data)
  )
    output.textContent = "RPC received · " + e.data
})
const requested = url.searchParams.get("data")
select(Object.hasOwn(cases, requested) ? requested : "demo")
