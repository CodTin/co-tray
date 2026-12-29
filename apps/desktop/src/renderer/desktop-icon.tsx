const paths = {
  open: "M6 18 18 6M7 6h11v11",
  sidebar: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16",
  Overview:
    "M4 3.5h5a1 1 0 0 1 1 1V10H3V4.5a1 1 0 0 1 1-1ZM14 3.5h6a1 1 0 0 1 1 1V10h-7ZM3 14h7v6.5H4a1 1 0 0 1-1-1ZM14 14h7v5.5a1 1 0 0 1-1 1h-6Z",
  Usage: "M4 20V12m5.3 8V5m5.4 15V9M20 20V3",
  Sessions:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3m6 0h4",
  Resources:
    "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  Alerts: "M5.5 10a6.5 6.5 0 0 1 13 0c0 5 2 5 2 7H3.5c0-2 2-2 2-7ZM10 20a2.5 2.5 0 0 0 4 0",
  Settings:
    "M9.5 4.5 10 2h4l.5 2.5 2.6 1.4 2.3-.8 2 3.5-1.9 1.7v3.4l1.9 1.7-2 3.5-2.3-.8-2.6 1.4L14 22h-4l-.5-2.5-2.6-1.4-2.3.8-2-3.5 1.9-1.7v-3.4L2.6 8.6l2-3.5 2.3.8ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
  balance:
    "M20 9V7H5.5a2.5 2.5 0 0 1-.4-5L17 2v5M3 4.5V18a2 2 0 0 0 2 2h15v-5m1-4h-5a2 2 0 0 0 0 4h5Z",
  rate: "M13.5 2 4 14h7l-.5 8L20 10h-7Z",
  active: "M2 12h5l3-8 4 16 3-8h5",
  refresh: "M20 10a8 8 0 1 0-1.1 6M20 4v6h-6",
  chevron: "m9 6 6 6-6 6",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0",
  trend: "M3 4v16h18M7 14l4-5 4 3 5-7",
  appearance: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 0v20M16 7v10m3-8v6",
  data: "M20 6a8 3.5 0 1 1-16 0 8 3.5 0 1 1 16 0ZM4 6v12a8 3.5 0 0 0 16 0V6M4 12a8 3.5 0 0 0 16 0",
  about: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM12 11v5m0-9v.3",
}
export function DesktopIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
