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
      className="border-b bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60"
    >
      <ul className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto px-4 py-2 text-sm">
        {items.map((item) => {
          const active = isActive(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors',
                  active
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {item.label}
                {item.badge != null && item.badge > 0 ? (
                  <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                    {item.badge}
                  </Badge>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default NavLinks;
