import type { Metadata } from 'next';
import './globals.css';
import { Toaster } from '@/components/ui/sonner';
import { Nav } from '@/components/nav';
import { BudgetHeader } from '@/components/budget-header';
import { Separator } from '@/components/ui/separator';

export const metadata: Metadata = { title: 'Wardrobe', description: 'Personal wardrobe app' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground min-h-screen">
        <header className="sticky top-0 z-40">
          <Nav />
          {/* App-wide faint budget gauge (money screens get the detail). */}
          <div className="bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <BudgetHeader />
          </div>
          <Separator />
        </header>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
