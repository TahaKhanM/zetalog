import { badgeFor } from '@/lib/uni-brand';

const BADGE_PX = { table: 24, profile: 32, masthead: 48 } as const;

export function UniBadge({
  slug,
  name,
  size = 'table',
}: {
  slug: string;
  name: string;
  size?: 'table' | 'profile' | 'masthead';
}): React.JSX.Element {
  const brand = badgeFor(slug, name);
  const className = size === 'table' ? 'uni-badge' : `uni-badge uni-badge--${size}`;
  if (brand.logo !== undefined) {
    return (
      <img
        src={brand.logo}
        alt={`${name} badge`}
        title={name}
        className={`${className} uni-badge--logo`}
        width={BADGE_PX[size]}
        height={BADGE_PX[size]}
      />
    );
  }
  return (
    <span
      className={className}
      style={{ backgroundColor: brand.bg, color: brand.fg }}
      title={name}
      aria-label={`${name} badge`}
    >
      {brand.monogram}
    </span>
  );
}
