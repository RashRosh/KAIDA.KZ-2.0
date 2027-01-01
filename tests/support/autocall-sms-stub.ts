export interface RecordedAutoCallSmsRequest {
  url: string;
  idempotencyKey: string | null;
  number: string;
  code: string;
  language: string;
  ttl: number;
  customId: string;
  brand?: string;
}

export interface AutoCallSmsStubState {
  expectedToken: string | null;
  requests: RecordedAutoCallSmsRequest[];
  nextId: number;
  nextResponse: {
    status: number;
    body?: unknown;
    headers?: Record<string, string>;
    delayMs?: number;
  } | null;
}

export function createAutoCallSmsStubState(expectedToken: string | null = null): AutoCallSmsStubState {
  return {
    expectedToken,
    requests: [],
    nextId: 1000,
    nextResponse: null,
  };
}

export async function handleAutoCallSmsStubRequest(
  request: Request,
  state: AutoCallSmsStubState,
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'GET' && url.pathname === '/__stats') {
    return Response.json({ ok: true, count: state.requests.length });
  }

  if (request.method === 'GET' && url.pathname === '/__requests') {
    const number = url.searchParams.get('number');
    const items = number ? state.requests.filter((r) => r.number === number) : state.requests;
    return Response.json({ requests: items });
  }

  if (request.method === 'POST' && url.pathname === '/__reset') {
    state.requests.length = 0;
    state.nextResponse = null;
    return Response.json({ ok: true });
  }

  if (request.method !== 'POST' || url.pathname !== '/api/v1/otp/sms') {
    return Response.json({ message: 'Not found.' }, { status: 404 });
  }

  const auth = request.headers.get('authorization');
  if (state.expectedToken && auth !== `Bearer ${state.expectedToken}`) {
    return Response.json({ message: 'Unauthenticated.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'invalid_request', message: 'Invalid JSON' }, { status: 422 });
  }

  const override = state.nextResponse;
  state.nextResponse = null;
  if (override?.delayMs) {
    await new Promise((resolve) => setTimeout(resolve, override.delayMs));
  }

  const recorded: RecordedAutoCallSmsRequest = {
    url: url.pathname,
    idempotencyKey: request.headers.get('idempotency-key'),
    number: String(body.number ?? ''),
    code: String(body.code ?? ''),
    language: String(body.language ?? ''),
    ttl: Number(body.ttl ?? 0),
    customId: String(body.custom_id ?? ''),
    ...(typeof body.brand === 'string' ? { brand: body.brand } : {}),
  };
  state.requests.push(recorded);

  if (override) {
    if (typeof override.body === 'string') {
      return new Response(override.body, {
        status: override.status,
        headers: { 'content-type': 'text/plain', ...override.headers },
      });
    }
    return Response.json(override.body ?? { error: 'mock_error', message: 'Mock error' }, {
      status: override.status,
      headers: override.headers,
    });
  }

  const id = state.nextId++;
  return Response.json(
    {
      id,
      channel: 'sms',
      number: recorded.number,
      code: recorded.code,
      language: recorded.language,
      status: 'sent',
      reason: null,
      cost: 18,
      custom_id: recorded.customId,
      ...(recorded.brand ? { brand: recorded.brand, brand_status: 'approved' } : {}),
    },
    { status: 201 },
  );
}
