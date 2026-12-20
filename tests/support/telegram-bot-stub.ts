export interface RecordedTelegramMessage {
  chatId: number;
  text: string;
  replyMarkup?: unknown;
  at: string;
}

// seller-tg-contact §7: what getChat answers for a Telegram user id (unknown ids answer `400 chat not found`).
export interface TelegramStubUser {
  username: string | null;
  status: 'ok' | 'not_found' | 'error';
}

export interface TelegramBotStubState {
  expectedToken: string | null;
  messages: RecordedTelegramMessage[];
  blockedChatIds: Set<number>;
  nextMessageId: number;
  users: Map<number, TelegramStubUser>;
  getChatCalls: number[];
}

export function createTelegramBotStubState(expectedToken: string | null = null): TelegramBotStubState {
  return {
    expectedToken,
    messages: [],
    blockedChatIds: new Set(),
    nextMessageId: 1,
    users: new Map(),
    getChatCalls: [],
  };
}

export async function handleTelegramStubRequest(
  request: Request,
  state: TelegramBotStubState,
): Promise<Response> {
  const url = new URL(request.url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

  if (request.method === 'GET' && url.pathname === '/__stats') {
    return json({ ok: true, count: state.messages.length });
  }

  if (request.method === 'GET' && url.pathname === '/__messages') {
    const chatIdParam = url.searchParams.get('chat_id');
    const chatId = chatIdParam ? Number(chatIdParam) : null;
    const messages = chatId !== null && Number.isFinite(chatId)
      ? state.messages.filter((message) => message.chatId === chatId)
      : state.messages;
    return json({ messages });
  }

  if (request.method === 'POST' && url.pathname === '/__reset') {
    state.messages.length = 0;
    state.blockedChatIds.clear();
    state.users.clear();
    state.getChatCalls.length = 0;
    return json({ ok: true });
  }

  // seller-tg-contact: set what getChat answers for one user id.
  if (request.method === 'POST' && url.pathname === '/__users') {
    const body = await request.json().catch(() => null) as { id?: number; username?: string | null; status?: TelegramStubUser['status'] } | null;
    if (!body || typeof body.id !== 'number') return json({ ok: false }, 400);
    state.users.set(body.id, {
      username: typeof body.username === 'string' ? body.username : null,
      status: body.status === 'not_found' || body.status === 'error' ? body.status : 'ok',
    });
    return json({ ok: true });
  }

  if (request.method === 'GET' && url.pathname === '/__getchat') {
    return json({ calls: state.getChatCalls });
  }

  if (request.method === 'POST' && url.pathname === '/__block') {
    const body = await request.json().catch(() => null) as { chat_id?: number; blocked?: boolean } | null;
    if (!body || typeof body.chat_id !== 'number') return json({ ok: false }, 400);
    if (body.blocked === false) state.blockedChatIds.delete(body.chat_id);
    else state.blockedChatIds.add(body.chat_id);
    return json({ ok: true });
  }

  const match = /^\/bot([^/]+)\/sendMessage$/.exec(url.pathname);
  if (request.method === 'POST' && match) {
    const token = decodeURIComponent(match[1]!);
    if (state.expectedToken && token !== state.expectedToken) {
      return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
    }
    const body = await request.json().catch(() => null) as {
      chat_id?: number;
      text?: string;
      reply_markup?: unknown;
    } | null;
    if (!body || typeof body.chat_id !== 'number' || typeof body.text !== 'string') {
      return json({ ok: false, error_code: 400, description: 'Bad Request' }, 400);
    }
    if (state.blockedChatIds.has(body.chat_id)) {
      return json({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 403);
    }
    state.messages.push({
      chatId: body.chat_id,
      text: body.text,
      replyMarkup: body.reply_markup,
      at: new Date().toISOString(),
    });
    return json({ ok: true, result: { message_id: state.nextMessageId++ } }, 200);
  }

  const getChat = /^\/bot([^/]+)\/getChat$/.exec(url.pathname);
  if (request.method === 'POST' && getChat) {
    const token = decodeURIComponent(getChat[1]!);
    if (state.expectedToken && token !== state.expectedToken) {
      return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
    }
    const body = await request.json().catch(() => null) as { chat_id?: number } | null;
    if (!body || typeof body.chat_id !== 'number') {
      return json({ ok: false, error_code: 400, description: 'Bad Request' }, 400);
    }
    state.getChatCalls.push(body.chat_id);
    const user = state.users.get(body.chat_id);
    if (!user || user.status === 'not_found') {
      return json({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }, 400);
    }
    if (user.status === 'error') {
      return json({ ok: false, error_code: 500, description: 'Internal Server Error' }, 500);
    }
    return json({
      ok: true,
      result: { id: body.chat_id, type: 'private', first_name: 'Seller', ...(user.username ? { username: user.username } : {}) },
    }, 200);
  }

  return json({ ok: false, error_code: 404, description: 'Not Found' }, 404);
}
