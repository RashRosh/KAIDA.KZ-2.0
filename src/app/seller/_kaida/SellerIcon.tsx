// Thin seller wrapper delegating all UI line icons to the unified semantic registry (`KaidaIcon`).
import { KaidaIcon } from '../../_components/KaidaIcon';

export const SELLER_ICON_NAMES = [
  'grid',
  'pin',
  'more',
  'plus',
  'clock',
  'check',
  'checkCircle',
  'pause',
  'eyeOff',
  'shield',
  'alert',
  'list',
  'right',
  'down',
  'leaf',
  'refresh',
  'pencil',
  'tag',
  'user',
  'layers',
  'search',
  'left',
  'close',
  'power',
  'eye',
  'mic',
  'play',
  'stop',
  'camera',
  'image',
  'telegram',
  'whatsapp',
  'logout',
  'external',
  'route',
  'aim',
  'link',
  'storefront',
  'price-list',
  'archive-box',
  'flag',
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

export type SellerIconName = (typeof SELLER_ICON_NAMES)[number];

export function SellerIcon({
  name,
  filled = false,
  size = 24,
  className,
}: {
  name: SellerIconName;
  filled?: boolean;
  size?: number;
  className?: string;
}) {
  return <KaidaIcon name={name} filled={filled} size={size} className={className} />;
}
