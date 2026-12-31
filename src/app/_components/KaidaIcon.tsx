// Unified Semantic Icon Registry (KAIDA Design Baseline — 24×24, stroke 2, round caps/joins).
// Single source of truth for all UI line icons across Buyer, Seller, and Operator surfaces.
// Attribution: `aim` and `refresh` follow QingIcon (Apache-2.0); `whatsapp` and `telegram`
// follow Tabler Icons (MIT). Brand marks (KaidaWordmark, KaidaMark, i-logo) and official
// full-color messenger assets in ContactIcons remain separate.

export const KAIDA_ICON_NAMES = [
  'aim',
  'alert',
  'archive-box',
  'arrow',
  'arrow-left',
  'bell',
  'blocked',
  'calendar',
  'camera',
  'chart',
  'check',
  'checkCircle',
  'clock',
  'close',
  'copy',
  'document',
  'down',
  'download',
  'external',
  'eye',
  'eyeOff',
  'filter',
  'flag',
  'globe',
  'grid',
  'heart',
  'help-circle',
  'image',
  'info',
  'layers',
  'leaf',
  'left',
  'link',
  'list',
  'lock',
  'logout',
  'message-circle',
  'mic',
  'more',
  'pause',
  'pencil',
  'phone',
  'pin',
  'play',
  'plus',
  'power',
  'price-list',
  'refresh',
  'right',
  'route',
  'search',
  'share',
  'shield',
  'sort',
  'sparkles',
  'stop',
  'storefront',
  'switch-role',
  'tag',
  'telegram',
  'trash',
  'user',
  'whatsapp',
] as const;

export type KaidaIconName = (typeof KAIDA_ICON_NAMES)[number];

export const KAIDA_ICON_ALIASES: Readonly<Record<string, KaidaIconName>> = {
  store: 'storefront',
  archive: 'archive-box',
  box: 'archive-box',
  eyeoff: 'eyeOff',
  'eye-off': 'eyeOff',
  'check-circle': 'checkCircle',
  'chevron-left': 'left',
  'chevron-right': 'right',
  'chevron-down': 'down',
  'arrow-right': 'arrow',
  'bar-chart': 'chart',
  'arrow-left-right': 'switch-role',
  msg: 'message-circle',
  locate: 'aim',
  scale: 'document',
  history: 'clock',
  send: 'telegram',
};

export type KaidaIconAlias = keyof typeof KAIDA_ICON_ALIASES;

const CANONICAL_NAME_SET: ReadonlySet<string> = new Set(KAIDA_ICON_NAMES);

export function resolveKaidaIconName(name: string): KaidaIconName | null {
  if (CANONICAL_NAME_SET.has(name)) {
    return name as KaidaIconName;
  }
  if (Object.hasOwn(KAIDA_ICON_ALIASES, name)) {
    return KAIDA_ICON_ALIASES[name] ?? null;
  }
  return null;
}

const ICON_PATHS: Record<KaidaIconName, React.ReactNode> = {
  aim: (
    <path d="M12 2V5M12 19V22M5 12H2M22 12H19M20.5 12C20.5 16.6944 16.6944 20.5 12 20.5C7.30558 20.5 3.5 16.6944 3.5 12C3.5 7.30558 7.30558 3.5 12 3.5C16.6944 3.5 20.5 7.30558 20.5 12ZM15 12C15 13.6569 13.6569 15 12 15C10.3431 15 9 13.6569 9 12C9 10.3431 10.3431 9 12 9C13.6569 9 15 10.3431 15 12Z" />
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16.5v.01" />
    </>
  ),
  'archive-box': (
    <>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
      <path d="M10 13h4" />
    </>
  ),
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  'arrow-left': <path d="M19 12H5M11 6l-6 6 6 6" />,
  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </>
  ),
  blocked: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  chart: <path d="M4 20h16M7 20v-8M12 20V5M17 20v-11" />,
  check: <path d="M5 13l4 4L19 7" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  document: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </>
  ),
  down: <path d="M6 9l6 6 6-6" />,
  download: (
    <>
      <path d="M12 4v11" />
      <path d="M7.5 10.5L12 15l4.5-4.5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M10 14L20 4" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-2.4 3.2M6.5 7.5C4.6 8.9 3.3 10.7 2.5 12c1 2 4.5 6 9.5 6 1.4 0 2.7-.3 3.8-.8" />
    </>
  ),
  filter: <path d="M4 5h16l-6.5 7.5V19l-3-1.5v-5L4 5z" />,
  flag: <path d="M5 21V4m0 1h12l-2 4.5L17 14H5" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 3.5 9 14 14 0 0 1-3.5 9 14 14 0 0 1-3.5-9A14 14 0 0 1 12 3z" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  'help-circle': (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2.2-2.3 3.4" />
      <path d="M12 17h.01" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M20.5 16l-5-5-8.5 8.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 12l9 5 9-5M3 16l9 5 9-5" />
    </>
  ),
  leaf: (
    <>
      <path d="M12 3c4 2.5 6 5.5 6 9s-2.5 6-6 7c-3.5-1-6-3.5-6-7s2-6.5 6-9z" />
      <path d="M12 22V9M12 15l-3-2M12 12l3-2" />
    </>
  ),
  left: <path d="M15 5l-7 7 7 7" />,
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  list: <path d="M5 6h14M5 12h14M5 18h9" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  'message-circle': <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-4 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  pause: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6M14 9v6" />
    </>
  ),
  pencil: <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z" />,
  pin: (
    <>
      <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  power: (
    <>
      <path d="M12 3v9" />
      <path d="M7.6 6.6a8 8 0 1 0 8.8 0" />
    </>
  ),
  'price-list': (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </>
  ),
  refresh: (
    <path d="M20.736 12.5C20.4768 17.0998 16.6647 20.75 12 20.75C7.16751 20.75 3.25 16.8325 3.25 12C3.25 7.16751 7.16751 3.25 12 3.25C15.5881 3.25 18.6717 5.40967 20.0219 8.5M20.5 4.5V8.5H16.5" />
  ),
  right: <path d="M9 5l7 7-7 7" />,
  route: (
    <>
      <circle cx="6" cy="19" r="3" />
      <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
      <circle cx="18" cy="5" r="3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.5-4.5" />
    </>
  ),
  share: (
    <>
      <path d="m8.6 10.5 6.8-4m-6.8 7 6.8 4" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="5" r="3" />
      <circle cx="18" cy="19" r="3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  sort: (
    <>
      <path d="M8 5v14M4 9l4-4 4 4" />
      <path d="M16 19V5M12 15l4 4 4-4" />
    </>
  ),
  sparkles: <path d="M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3z" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
  storefront: (
    <>
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 12v8h14v-8" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  'switch-role': (
    <>
      <path d="M16 4l4 4-4 4" />
      <path d="M4 8h16" />
      <path d="M8 20l-4-4 4-4" />
      <path d="M20 16H4" />
    </>
  ),
  tag: (
    <>
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L3 13V4h9l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="8" cy="9" r="1.25" />
    </>
  ),
  telegram: <path d="M15 10l-4 4 6 6 4-16-18 7 4 2 2 6 3-4" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  whatsapp: (
    <>
      <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
      <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
    </>
  ),
};

export type KaidaIconProps = {
  name: KaidaIconName;
  filled?: boolean;
  size?: number;
  className?: string;
};

export function KaidaIcon({ name, filled = false, size = 24, className }: KaidaIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
