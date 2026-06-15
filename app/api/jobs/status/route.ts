import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter(Boolean);
  // Phase-0 stub: real impl SELECTs jobs.status WHERE id = ANY($1). Returns 'unknown' for now.
  const statuses = ids.map((id) => ({ id, status: 'unknown' as const }));
  return NextResponse.json({ jobs: statuses });
}
