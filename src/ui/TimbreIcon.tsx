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
  if (timbre === 'oud') {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 9c-2-1-3 0-5 2-3 3-4 6-1.6 8.6 2.6 2.5 5.7 1.5 8.7-1.5 2-2 2.7-3 1.7-5l5-6-2-2-6 5Z" />
      <circle cx="10.6" cy="14.9" r="1.4" /><path d="m8 18 2-2m3-3 7-7m0 0 1-3" />
    </svg>
  }
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 3.5v6.2a3 3 0 0 0 6 0V3.5M12 12.7V20.5" /><circle cx="12" cy="20.5" r="1.2" fill="currentColor" />
  </svg>
}

export function SliceToolIcon({ size = 15 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 4v16" />
    <path d="M11 7.5 19 12l-8 4.5V7.5Z" fill="currentColor" />
  </svg>
}

export function BrushToolIcon({ size = 15 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="7.5" strokeDasharray="3.2 2.4" />
    <circle cx="12" cy="12" r="3" fill="currentColor" />
  </svg>
}

export function BoxToolIcon({ size = 15 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4.5" y="5.5" width="15" height="13" rx="2" strokeDasharray="3.5 2.5" />
    <path d="M9.5 12h5M12 9.5v5" />
  </svg>
}

export function AudioBrushIcon({ size = 15 }: { size?: number }) {
  return <BrushToolIcon size={size} />
}

export function MagnetIcon({ size = 14 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <g transform="rotate(-35 12 12)">
      <path d="M6 15V9.5a6 6 0 0 1 12 0V15h-3.6V9.7a2.4 2.4 0 0 0-4.8 0V15H6Z" />
      <path d="M6 15h3.6v2.8H6zM14.4 15H18v2.8h-3.6z" fill="currentColor" />
    </g>
  </svg>
}
