import { createServer } from 'node:http';
import { createAutoCallSmsStubState, handleAutoCallSmsStubRequest } from './autocall-sms-stub';

// Loopback-only AutoCall.kz SMS OTP stub server for deterministic E2E & integration testing.
// Usage: `tsx tests/support/autocall-sms-stub-server.ts <port>`
const port = Number(process.argv[2] ?? 3197);
const state = createAutoCallSmsStubState(process.env.STUB_AUTOCALL_API_TOKEN || null);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value);
  }
  const init: RequestInit = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = Buffer.concat(chunks);
  }
  const response = await handleAutoCallSmsStubRequest(
    new Request(`http://127.0.0.1:${port}${req.url}`, init),
    state,
  );
  const contentType = response.headers.get('content-type') ?? 'application/json';
  res.writeHead(response.status, { 'content-type': contentType });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1');
