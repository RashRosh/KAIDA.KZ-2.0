import { NextResponse } from 'next/server';
import { listMarketDirectory } from '../../../modules/locations/market/list-market-directory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// B-MARKET-TEXT: the KAIDA-curated market directory (public reference data, no personal data in it).
export async function GET(): Promise<Response> {
  try {
    const markets = await listMarketDirectory();
    return NextResponse.json({ markets }, { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    console.error('Market directory read failed');
    return NextResponse.json({ error: { code: 'MARKETS_UNAVAILABLE', message: 'Не удалось загрузить список рынков.' } }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
