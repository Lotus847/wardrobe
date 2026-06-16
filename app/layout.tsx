import type { Metadata } from 'next';
import { Bricolage_Grotesque, Hanken_Grotesk } from 'next/font/google';
import './globals.css';
import { Toaster } from '@/components/ui/sonner';
import { Nav } from '@/components/nav';
import { BudgetHeader } from '@/components/budget-header';

// Distinctive type pairing (self-hosted by next/font, with a system fallback so a
// font fetch never blocks render): Bricolage Grotesque for editorial display
// headings, Hanken Grotesk for clean, sporty body copy. Deliberately NOT Inter.
const display = Bricolage_Grotesque({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-bricolage',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

const sans = Hanken_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-hanken',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

export const metadata: Metadata = { title: 'Wardrobe', description: 'Personal wardrobe app' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${sans.variable}`}
      style={
        {
          '--font-display': `var(--font-bricolage), 'Bricolage'`,
          '--font-sans': `var(--font-hanken), 'Hanken'`,
        } as React.CSSProperties
      }
    >
      <body className="min-h-screen antialiased">
        <header className="sticky top-0 z-40">
          {/* Thin collegiate top rule: navy → olive → tan, the palette in a hairline. */}
          <div className="h-0.5 w-full bg-gradient-to-r from-primary via-olive to-secondary" />
          <Nav />
          {/* App-wide faint budget gauge (money screens get the detail). */}
          <div className="border-b border-border/70 bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/65">
            <BudgetHeader />
          </div>
        </header>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
