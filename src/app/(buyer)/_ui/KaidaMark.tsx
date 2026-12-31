import { BrandMark, type BrandMarkVariant } from '../../_components/BrandMark';

export function KaidaMark({
  className,
  arcClassName,
  variant = 'glyph',
}: {
  className?: string;
  arcClassName?: string;
  variant?: BrandMarkVariant;
}) {
  return <BrandMark className={className} arcClassName={arcClassName} variant={variant} />;
}
