// Thin buyer wrapper delegating all UI line icons to the unified semantic registry (`KaidaIcon`).
// Brand wordmark (`KaidaWordmark`) delegates to the canonical ASTAP `BrandWordmark`.
import { BrandWordmark } from '../../_components/BrandMark';
import { KaidaIcon } from '../../_components/KaidaIcon';
import home from './search-home.module.css';

export const SEARCH_ICON_NAMES = [
  'search',
  'pin',
  'heart',
  'more',
  'phone',
  'whatsapp',
  'telegram',
  'route',
  'leaf',
  'alert',
  'close',
  'left',
  'right',
  'down',
  'user',
  'refresh',
  'blocked',
  'aim',
  'arrow',
  'clock',
  'calendar',
  'check',
  'flag',
  'share',
  'logout',
  'external',
  'sort',
  'storefront',
  'price-list',
  'archive-box',
  'document',
  'switch-role',
  'chart',
  'sparkles',
  'help-circle',
  'globe',
  'bell',
  'download',
  'message-circle',
  'arrow-left',
] as const;

export type SearchIconName = (typeof SEARCH_ICON_NAMES)[number];

export function SearchIcon({
  name,
  filled = false,
  size = 24,
  className,
}: {
  name: SearchIconName;
  filled?: boolean;
  size?: number;
  className?: string;
}) {
  return <KaidaIcon name={name} filled={filled} size={size} className={className} />;
}

// D6 / B02 full ASTAP wordmark (exact owner vector curves).
export function KaidaWordmark({ markHidden = false }: { markHidden?: boolean }) {
  return (
    <BrandWordmark
      className={home.wordmark}
      height={26}
      style={markHidden ? { opacity: 0 } : undefined}
    />
  );
}
