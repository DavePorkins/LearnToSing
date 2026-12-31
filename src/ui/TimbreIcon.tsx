import type { Timbre } from '../audio/synth'

export function TimbreIcon({ timbre, size = 16 }: { timbre: Timbre; size?: number }) {
  if (timbre === 'warmPiano') {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" /><path d="M9 5v14M15 5v14" /><path d="M9 5v7M15 5v7" strokeWidth="3.2" />
    </svg>
  }
  if (timbre === 'softPad') {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9.5c3-3.5 6-3.5 9 0s6 3.5 9 0" /><path d="M3 14.5c3-3.5 6-3.5 9 0s6 3.5 9 0" opacity="0.65" />
    </svg>
  }
  if (timbre === 'organ') {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 15V8a1 1 0 0 1 2 0v7M9 15V5a1 1 0 0 1 2 0v10M13 15V5a1 1 0 0 1 2 0v10M17 15V8a1 1 0 0 1 2 0v7" />
      <rect x="3.5" y="15" width="17" height="4.5" rx="1.2" />
    </svg>
  }
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 3.5v6.2a3 3 0 0 0 6 0V3.5M12 12.7V20.5" /><circle cx="12" cy="20.5" r="1.2" fill="currentColor" />
  </svg>
}

export function AudioBrushIcon({ size = 15 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 12h2m14 0h2M6.5 9v6M10 6.5v11M13.5 9.5v5M17 8v8" />
  </svg>
}

export function MagnetIcon({ size = 15 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 14V8a7 7 0 0 1 14 0v6h-3.8V8.2a3.2 3.2 0 0 0-6.4 0V14H5Z" />
    <path d="M5 14h3.8v3H5zM15.2 14H19v3h-3.8z" fill="currentColor" />
    <path d="M9.5 19.5c1.5 1.1 3.5 1.1 5 0" strokeWidth="1.6" />
    <circle cx="12" cy="21.2" r="1.15" fill="currentColor" stroke="none" />
  </svg>
}
