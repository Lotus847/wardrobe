'use client';

// Client island for the nav bar: renders the link row with active-route styling
// (usePathname) and the cart / pending-purchase count badges passed down from the
// RSC <Nav>. Home points at /outfits per the plan.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  label: string;
  badge?: number;
}

export function NavLinks({
  cartCount,
  pendingCount,
}: {
  cartCount: number;
  pendingCount: number;
}) {
  const pathname = usePathname();

  const items: NavItem[] = [
    { href: '/outfits', label: 'Home' },
    { href: '/wardrobe', label: 'Wardrobe' },
    { href: '/discover', label: 'Discover' },
    { href: '/cart', label: 'Cart', badge: cartCount },
    { href: '/purchases', label: 'Purchases', badge: pendingCount },
    { href: '/settings', label: 'Settings' },
  ];

  const isActive = (href: string) =>
    href === '/outfits'
      ? pathname === '/' || pathname === '/outfits'
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav
      aria-label="Primary"
      className="bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/65"
    >
      <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-2.5">
        <Link
          href="/outfits"
          className="shrink-0 select-none font-display text-base font-bold uppercase tracking-[0.18em] text-primary"
          aria-label="Wardrobe home"
        >
          Ward<span className="text-olive">robe</span>
        </Link>
        <ul className="flex items-center gap-0.5 overflow-x-auto text-sm">
          {items.map((item) => {
            const active = isActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium tracking-tight transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-secondary hover:text-secondary-foreground',
                  )}
                >
                  {item.label}
                  {item.badge != null && item.badge > 0 ? (
                    <Badge
                      className={cn(
                        'h-4 min-w-4 justify-center rounded-full border-transparent px-1 py-0 text-[10px] tabular-nums',
                        active
                          ? 'bg-primary-foreground/20 text-primary-foreground'
                          : 'bg-olive text-olive-foreground',
                      )}
                    >
                      {item.badge}
                    </Badge>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

export default NavLinks;
