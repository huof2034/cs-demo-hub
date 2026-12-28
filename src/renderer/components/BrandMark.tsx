export function BrandMark({ size = 32 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <rect x="1" y="1" width="62" height="62" rx="15" fill="#24272B" stroke="#3A3E43" strokeWidth="2" />
    <path d="M22 16H14V48H22M42 16H50V48H42" stroke="#E9E9E5" strokeWidth="4" strokeLinejoin="round" />
    <path d="M27 21L43 32L27 43V21Z" fill="#EBA263" />
  </svg>
}

export function TitleBar({ version }: { version: string }) {
  return <div className="window-titlebar"><div className="window-titlebar-content"><BrandMark size={21} /><span>CS Demo Hub</span><span className="window-titlebar-caption">v{version}</span></div></div>
}
