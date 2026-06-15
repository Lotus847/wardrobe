// Generates a deterministic, dependency-free SVG swatch for seed/placeholder
// images: a solid `c` rectangle with the `l` label centered. URL scheme:
//   /placeholder/<slug>?c=<hex>&l=<label>
// The <slug> is cosmetic (keeps URLs readable / cache-distinct); color + label
// come from the query string.
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export const runtime = 'nodejs';

const W = 600;
const H = 800;

/** Normalize a user-supplied hex to a safe `#RRGGBB` (default neutral gray). */
function safeHex(raw: string | null): string {
  const hex = (raw ?? '').replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return `#${hex.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    const [r, g, b] = hex.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#9aa0a6';
}

/** Escape text for safe inclusion in SVG/XML. */
function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Pick a legible text color (black/white) for a given background hex. */
function textColorFor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  // Relative luminance (perceptual-ish); light bg -> dark text and vice versa.
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#1a1a1a' : '#ffffff';
}

export async function GET(req: NextRequest): Promise<Response> {
  const c = safeHex(req.nextUrl.searchParams.get('c'));
  const label = escapeXml((req.nextUrl.searchParams.get('l') ?? '').slice(0, 60));
  const fg = textColorFor(c);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">
  <rect width="${W}" height="${H}" fill="${c}"/>
  <text x="50%" y="50%" fill="${fg}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="40" font-weight="600" text-anchor="middle" dominant-baseline="middle">${label}</text>
</svg>`;

  return new NextResponse(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
