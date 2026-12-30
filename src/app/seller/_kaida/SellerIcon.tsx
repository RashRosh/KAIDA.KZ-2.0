// E1: line icons transcribed from the current S01/S15/S16 canvas (24 px, stroke 2), not the legacy icon pack.
export type SellerIconName = 'grid' | 'pin' | 'more' | 'plus' | 'clock' | 'check' | 'checkCircle' | 'pause' | 'eyeOff' | 'shield' | 'alert' | 'list' | 'right' | 'down' | 'leaf' | 'refresh' | 'pencil' | 'tag' | 'user' | 'layers' | 'search' | 'left' | 'close' | 'power' | 'eye' | 'mic' | 'play' | 'stop' | 'camera' | 'image' | 'telegram' | 'whatsapp';

export function SellerIcon({ name, size = 24, className }: { name: SellerIconName; size?: number; className?: string }) {
  const paths: Record<SellerIconName, React.ReactNode> = {
    grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
    pin: <><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" /><circle cx="12" cy="10" r="2.5" /></>,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    check: <path d="M5 12l5 5 9-10" />,
    checkCircle: <><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></>,
    pause: <><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></>,
    eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-2.4 3.2M6.5 7.5C4.6 8.9 3.3 10.7 2.5 12c1 2 4.5 6 9.5 6 1.4 0 2.7-.3 3.8-.8" /></>,
    shield: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
    alert: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" /></>,
    list: <path d="M5 6h14M5 12h14M5 18h9" />,
    right: <path d="M9 6l6 6-6 6" />,
    down: <path d="M6 9l6 6 6-6" />,
    leaf: <><path d="M12 3c4 2.5 6 5.5 6 9s-2.5 6-6 7c-3.5-1-6-3.5-6-7s2-6.5 6-9z" /><path d="M12 22V9M12 15l-3-2M12 12l3-2" /></>,
    refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />,
    pencil: <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />,
    tag: <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L3 13V4h9l8.59 8.59a2 2 0 0 1 0 2.82z" /><circle cx="8" cy="9" r="1.25" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></>,
    layers: <><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 12l9 5 9-5M3 16l9 5 9-5" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></>,
    left: <path d="M19 12H5M12 5l-7 7 7 7" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    power: <><path d="M12 3v9" /><path d="M7.6 6.6a8 8 0 1 0 8.8 0" /></>,
    eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" /><circle cx="12" cy="12" r="3" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
    play: <path d="M8 5.5v13l10.5-6.5z" />,
    stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
    camera: <><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13" r="3.5" /></>,
    image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="M20.5 16l-5-5-8.5 8.5" /></>,
    telegram: <path d="M15 10l-4 4 6 6 4-16-18 7 4 2 2 6 3-4" />,
    whatsapp: <><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" /><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {paths[name]}
    </svg>
  );
}
