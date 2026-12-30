import { NextResponse, type NextRequest } from 'next/server';
import { reverseGeocodeActiveAddressDirectory } from '@/modules/address-directory/application/reverse-geocode';
import { locationGeoSchema } from '@/modules/locations/contracts/location.contract';
import { fail, noStore } from '../../points/_shared';
import { lookupFailure } from '../_lookup';

export const runtime = 'nodejs';

function coordinate(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  const value = values[0]?.trim();
  return values.length === 1 && value && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    ? Number(value) : undefined;
}

export async function GET(request: NextRequest) {
  const failure = await lookupFailure(request);
  if (failure) return failure;
  const params = request.nextUrl.searchParams;
  const geo = locationGeoSchema.safeParse({ latitude: coordinate(params, 'lat'), longitude: coordinate(params, 'lng') });
  if (!geo.success) return fail('INVALID_GEO', 'Проверьте координаты.', 400);
  try {
    const result = await reverseGeocodeActiveAddressDirectory(geo.data.latitude, geo.data.longitude);
    return NextResponse.json(result, { headers: noStore });
  } catch {
    return fail('ADDRESS_DIRECTORY_UNAVAILABLE', 'Справочник адресов недоступен.', 503);
  }
}
