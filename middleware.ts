import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { GATE_COOKIE, isGated } from '@/lib/auth';

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|unlock|api).*)'],
};

export function middleware(req: NextRequest) {
  if (isGated(req.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.next();
  }
  const url = req.nextUrl.clone();
  url.pathname = '/unlock';
  return NextResponse.redirect(url);
}
