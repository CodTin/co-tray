export function AccountIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 224 128" className="text-accent w-56 max-w-full">
      <defs>
        <pattern id="dots" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="6" cy="6" r="1.2" fill="currentColor" opacity="0.19" />
        </pattern>
      </defs>
      <ellipse cx="112" cy="64" rx="112" ry="64" fill="url(#dots)" />
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M64 78h33q15 0 15-15t15-15h30" strokeDasharray="3 6" />
        <circle cx="112" cy="63" r="4" className="fill-canvas" />
        <g transform="rotate(-8 61 73)">
          <rect x="30" y="42" width="62" height="62" rx="17" className="fill-accent-soft" />
          <circle cx="61" cy="66" r="9" className="fill-canvas" />
          <path d="M45 91c0-17 32-17 32 0Z" className="fill-canvas" />
        </g>
        <g transform="rotate(8 163 51)">
          <rect x="132" y="20" width="62" height="62" rx="17" fill="currentColor" />
          <path d="M153 61a9 9 0 0 1-1-18 12 12 0 0 1 23 4 7 7 0 0 1-1 14Z" stroke="white" />
        </g>
        <path d="M86 17v12m-6-6h12m54 71v10m-5-5h10" />
      </g>
    </svg>
  );
}
