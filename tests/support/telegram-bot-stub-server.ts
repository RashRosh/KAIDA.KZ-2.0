import { createServer } from 'node:http';
import { createTelegramBotStubState, handleTelegramStubRequest } from './telegram-bot-stub';

// Loopback-only Telegram Bot API stub server for deterministic E2E & integration testing.
// Usage: `tsx tests/support/telegram-bot-stub-server.ts <port>`
const port = Number(process.argv[2] ?? 3198);
const state = createTelegramBotStubState(process.env.STUB_TELEGRAM_BOT_TOKEN || null);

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
  const response = await handleTelegramStubRequest(
    new Request(`http://127.0.0.1:${port}${req.url}`, init),
    state,
  );
  res.writeHead(response.status, { 'content-type': 'application/json' });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1');
