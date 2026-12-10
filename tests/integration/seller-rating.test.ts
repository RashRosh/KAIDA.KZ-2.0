import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { connectTestDatabase } from './database';
import { digestSessionToken } from '../../src/modules/identity/crypto/session-token';
import { SESSION_COOKIE_NAME } from '../../src/modules/identity/session/session-cookie';
import { setupSeller } from '../../src/modules/sellers/application/setup-seller';
import { createCardChangeSet } from '../../src/modules/seller-input/application/card-change-sets';
import { confirmSellerChangeSet } from '../../src/modules/seller-input/application/confirm-seller-change-set';
import { cardCreateBodySchema } from '../../src/modules/seller-input/contracts/seller-card.contract';
import { listReports, loadReport, loadReportContext, resolveReport } from '../../src/modules/moderation/application/offer-reports';
import { submitVisitOutcome, visitorKeyHashForGuest, visitorKeyHashForUser } from '../../src/modules/moderation/application/visit-outcomes';
import { submitVisitOutcomeSchema } from '../../src/modules/moderation/contracts/visit-outcome.contract';
import { recordBuyerActionEvent } from '../../src/modules/buyer-action-events/application/record-buyer-action-event';
import { listSellerComplaints, replyToComplaint } from '../../src/modules/seller-rating/application/seller-complaints';
import { excludeComplaintFromRating, listRatingFlags, resolveRatingFlag } from '../../src/modules/seller-rating/application/operator-rating';
import { sellerRatingOf } from '../../src/modules/seller-rating/application/rating-store';
import { GET as complaintsRoute } from '../../src/app/api/seller/complaints/route';
import { POST as replyRoute } from '../../src/app/api/seller/complaints/[id]/reply/route';
import { POST as actionEventsRoute } from '../../src/app/api/offers/[id]/action-events/route';

let conn: Awaited<ReturnType<typeof connectTestDatabase>>;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const sellerUser = 'b9020000-0000-4000-8000-000000000001';
const otherSellerUser = 'b9020000-0000-4000-8000-000000000002';
const operatorUser = 'b9020000-0000-4000-8000-000000000003';
const buyers = Array.from({ length: 8 }, (_, i) => `b9020000-0000-4000-8000-00000000001${i}`);
const allUsers = [sellerUser, otherSellerUser, operatorUser, ...buyers];
const sellerSession = randomUUID();
const T = new Date();
const at = (ms: number) => () => new Date(T.getTime() + ms);
const deps = (ms = 0) => ({ database: conn.db, clock: at(ms) });
let sellerId: string;
let otherSellerId: string;
let otherLocationId: string;
let locationId: string;
const old = { url: process.env.DATABASE_URL, flag: process.env.BUYER_REPORTS_LOCAL_TESTING, secret: process.env.IDENTITY_OTP_HMAC_SECRET_HEX, origin: process.env.BUYER_ACTION_EVENTS_ORIGIN };

async function clean() {
  const p = conn.pool;
  const sellersQ = 'SELECT id FROM sellers WHERE owner_user_id = ANY($1::uuid[])';
  const owners = [sellerUser, otherSellerUser];
  await p.query(`DELETE FROM visit_outcome_rating_exclusions WHERE outcome_id IN (SELECT id FROM visit_outcomes WHERE seller_id IN (${sellersQ}))`, [owners]);
  await p.query(`DELETE FROM visit_outcomes WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query(`DELETE FROM seller_rating_flags WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query(`DELETE FROM buyer_action_events WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query(`DELETE FROM offer_reports WHERE offer_id IN (SELECT id FROM offers WHERE seller_id IN (${sellersQ}))`, [owners]);
  await p.query(`DELETE FROM offer_card_removals WHERE card_id IN (SELECT card_id FROM offers WHERE seller_id IN (${sellersQ}))`, [owners]);
  await p.query(`DELETE FROM seller_change_item_photos WHERE item_id IN (SELECT i.id FROM seller_change_items i JOIN seller_change_sets cs ON cs.id=i.change_set_id WHERE cs.seller_id IN (${sellersQ}))`, [owners]);
  await p.query(`DELETE FROM seller_change_items WHERE change_set_id IN (SELECT id FROM seller_change_sets WHERE seller_id IN (${sellersQ}))`, [owners]);
  await p.query(`DELETE FROM seller_change_sets WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query(`DELETE FROM offers WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query(`DELETE FROM locations WHERE seller_id IN (${sellersQ})`, [owners]);
  await p.query('DELETE FROM sellers WHERE owner_user_id = ANY($1::uuid[])', [owners]);
  await p.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [allUsers]);
  await p.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [allUsers]);
}

async function publishOffer(owner: string, location: string, title: string, ms = 0) {
  const set = await createCardChangeSet(owner, cardCreateBodySchema.parse({
    title, productId: null, price: '900', unit: { code: 'kg' }, pack: null, sellerComment: null, photoIds: [], points: [{ locationId: location }],
  }), deps(ms));
  const confirmed = await confirmSellerChangeSet(owner, set.id, deps(ms));
  const offerId = confirmed.items[0]!.resultOffer!.id;
  const ctx = await loadReportContext(offerId, 'ru', deps(ms));
  return { offerId, version: ctx.evidence.version };
}

type Offer = Awaited<ReturnType<typeof publishOffer>>;
async function answer(user: string, offer: Offer, outcome: 'matched' | 'problem', options: { browserKeyHash?: string | null; ms?: number } = {}) {
  return submitVisitOutcome(
    { kind: 'user', userId: user, browserKeyHash: options.browserKeyHash ?? null },
    offer.offerId,
    submitVisitOutcomeSchema.parse({
      submissionId: randomUUID(), version: offer.version, locale: 'ru', outcome,
      ...(outcome === 'problem' ? { reason: 'out_of_stock', text: 'Секрет покупателя' } : {}),
    }),
    deps(options.ms ?? 0),
  );
}

beforeAll(async () => {
  conn = await connectTestDatabase();
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.BUYER_REPORTS_LOCAL_TESTING = '1';
  process.env.IDENTITY_OTP_HMAC_SECRET_HEX = '2'.repeat(64);
  process.env.BUYER_ACTION_EVENTS_ORIGIN = 'test';
});

beforeEach(async () => {
  await clean();
  const longAgo = new Date(T.getTime() - 30 * DAY);
  for (const [i, id] of allUsers.entries()) {
    await conn.pool.query('INSERT INTO users(id,phone_e164,created_at) VALUES($1,$2,$3)', [id, `+77000995${String(i).padStart(3, '0')}`, longAgo]);
  }
  await conn.pool.query('INSERT INTO auth_sessions(id,user_id,token_digest,created_at,expires_at) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), sellerUser, digestSessionToken(sellerSession), new Date(), new Date(Date.now() + DAY)]);
  const setup = await setupSeller(sellerUser, { seller: { displayName: 'Продавец рейтинга' }, location: { name: 'Точка рейтинга', type: 'shop', addressText: 'ул. Рейтинговая, 1' } }, deps());
  sellerId = setup.id;
  locationId = setup.locations[0]!.id;
  const other = await setupSeller(otherSellerUser, { seller: { displayName: 'Другой продавец' }, location: { name: 'Другая точка', type: 'shop', addressText: 'ул. Другая, 2' } }, deps());
  otherSellerId = other.id;
  otherLocationId = other.locations[0]!.id;
});

afterAll(async () => {
  await clean();
  process.env.DATABASE_URL = old.url;
  process.env.BUYER_REPORTS_LOCAL_TESTING = old.flag;
  process.env.IDENTITY_OTP_HMAC_SECRET_HEX = old.secret;
  process.env.BUYER_ACTION_EVENTS_ORIGIN = old.origin;
  await conn.pool.end();
});

const signalOf = async (outcomeId: string) =>
  (await conn.pool.query('SELECT server_visit_signal FROM visit_outcomes WHERE id=$1', [outcomeId])).rows[0].server_visit_signal as boolean;

describe('seller rating slice 2a on PostgreSQL 18', () => {
  it('fixes the server visit signal from taps by the same account or browser in the last 14 days', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Сигнал визита');
    const browser = visitorKeyHashForGuest(randomUUID(), '2'.repeat(64));
    // Tap as a guest in this browser, answer later signed in from the same browser.
    expect(await recordBuyerActionEvent(offer.offerId, { action: 'route', surface: 'offer' }, { database: conn.db, guestKeyHash: browser, now: at(-2 * DAY) })).toBe('written');
    const withBrowser = await answer(buyers[0]!, offer, 'matched', { browserKeyHash: browser });
    expect(await signalOf(withBrowser.id)).toBe(true);
    // Tap signed in from a browser: only the browser key is stored, never an account-derived key.
    const signedInBrowser = visitorKeyHashForGuest(randomUUID(), '3'.repeat(64));
    expect(await recordBuyerActionEvent(offer.offerId, { action: 'contact', channel: 'phone', surface: 'search' }, {
      database: conn.db, guestKeyHash: signedInBrowser, resolveUserId: async () => buyers[1]!, now: at(-HOUR),
    })).toBe('written');
    const stored = await conn.pool.query('SELECT visitor_key_hash FROM buyer_action_events WHERE offer_id=$1 AND visitor_key_hash IS NOT NULL', [offer.offerId]);
    expect(stored.rows.map((r) => r.visitor_key_hash)).not.toContain(visitorKeyHashForUser(buyers[1]!));
    expect(stored.rows.map((r) => r.visitor_key_hash)).toContain(signedInBrowser);
    expect(await signalOf((await answer(buyers[1]!, offer, 'matched', { browserKeyHash: signedInBrowser })).id)).toBe(true);
    // A browser without taps gives no signal.
    expect(await signalOf((await answer(buyers[2]!, offer, 'matched', { browserKeyHash: visitorKeyHashForGuest(randomUUID(), '4'.repeat(64)) })).id)).toBe(false);
    // A tap older than 14 days, or none at all, gives no signal.
    const oldBrowser = visitorKeyHashForGuest(randomUUID(), '5'.repeat(64));
    await recordBuyerActionEvent(offer.offerId, { action: 'route', surface: 'offer' }, { database: conn.db, guestKeyHash: oldBrowser, resolveUserId: async () => buyers[3]!, now: at(-15 * DAY) });
    expect(await signalOf((await answer(buyers[3]!, offer, 'matched', { browserKeyHash: oldBrowser })).id)).toBe(false);
    // Without the option (visit outcomes off) the tap keeps no key.
    await recordBuyerActionEvent(offer.offerId, { action: 'route', surface: 'offer' }, { database: conn.db, now: at(0) });
    const keys = await conn.pool.query('SELECT visitor_key_hash FROM buyer_action_events WHERE offer_id=$1 ORDER BY occurred_at DESC LIMIT 1', [offer.offerId]);
    expect(keys.rows[0].visitor_key_hash).toBeNull();
  });

  it('stores the browser key on taps only while visit outcomes are enabled and sets the visitor cookie', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Ключ браузера');
    const request = () => new NextRequest(`http://localhost/api/offers/${offer.offerId}/action-events`, {
      method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ action: 'route', surface: 'offer' }),
    });
    const on = await actionEventsRoute(request(), { params: Promise.resolve({ id: offer.offerId }) });
    expect(on.status).toBe(204);
    expect(on.headers.get('set-cookie')).toMatch(/kaida_visitor=.*HttpOnly/i);
    process.env.BUYER_REPORTS_LOCAL_TESTING = '0';
    try {
      const off = await actionEventsRoute(request(), { params: Promise.resolve({ id: offer.offerId }) });
      expect(off.status).toBe(204);
      expect(off.headers.get('set-cookie')).toBeNull();
    } finally {
      process.env.BUYER_REPORTS_LOCAL_TESTING = '1';
    }
    // The best-effort write may finish after the response.
    await new Promise((r) => setTimeout(r, 300));
    const rows = await conn.pool.query('SELECT visitor_key_hash FROM buyer_action_events WHERE offer_id=$1 ORDER BY visitor_key_hash NULLS LAST', [offer.offerId]);
    expect(rows.rows.map((r) => r.visitor_key_hash === null)).toEqual([false, true]);
    expect(rows.rows[0].visitor_key_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('counts verified answers only, one per buyer per window, never the seller\'s own', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Учёт ответов');
    const second = await publishOffer(sellerUser, locationId, 'Учёт ответов 2');
    await answer(buyers[0]!, offer, 'matched');
    // The same buyer on another card of the same seller in the same window: the latest replaces.
    await answer(buyers[0]!, second, 'matched', { ms: HOUR });
    await answer(sellerUser, offer, 'matched');
    await submitVisitOutcome({ kind: 'guest', anonymousKeyHash: visitorKeyHashForGuest(randomUUID(), '2'.repeat(64)) }, offer.offerId,
      submitVisitOutcomeSchema.parse({ submissionId: randomUUID(), version: offer.version, locale: 'ru', outcome: 'matched' }), deps());
    const rating = await sellerRatingOf(conn.db, sellerId, at(2 * HOUR)());
    expect(rating).toEqual({ count: 1, matchedCount: 1, sharePercent: null, shown: false });
  });

  it('lets the seller reply once within 72 hours without seeing the buyer, and applies the reply to counting', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Жалоба продавцу');
    // The second buyer built a route from this browser before answering: the dispute then waits for the operator.
    const routeBrowser = visitorKeyHashForGuest(randomUUID(), '6'.repeat(64));
    await recordBuyerActionEvent(offer.offerId, { action: 'route', surface: 'offer' }, { database: conn.db, guestKeyHash: routeBrowser, now: at(-HOUR) });
    const first = await answer(buyers[0]!, offer, 'problem');
    const second = await answer(buyers[1]!, offer, 'problem', { browserKeyHash: routeBrowser });
    const third = await answer(buyers[2]!, offer, 'problem');

    const view = await listSellerComplaints(sellerId, deps(HOUR));
    expect(view.awaitingCount).toBe(3);
    expect(view.complaints.map((c) => c.state)).toEqual(['awaiting', 'awaiting', 'awaiting']);
    const serialized = JSON.stringify(view);
    for (const secret of [buyers[0]!, '+77000995', 'Секрет покупателя', visitorKeyHashForUser(buyers[0]!)]) expect(serialized).not.toContain(secret);

    await replyToComplaint(sellerId, first.reportId!, { reply: 'fixed', comment: '' }, deps(2 * HOUR));
    await replyToComplaint(sellerId, second.reportId!, { reply: 'disagree', comment: 'Товар был' }, deps(2 * HOUR));
    // The same reply again is accepted; a different one is refused.
    expect((await replyToComplaint(sellerId, second.reportId!, { reply: 'disagree', comment: 'Товар был' }, deps(3 * HOUR))).duplicate).toBe(true);
    await expect(replyToComplaint(sellerId, second.reportId!, { reply: 'fixed', comment: '' }, deps(3 * HOUR))).rejects.toMatchObject({ code: 'ALREADY_REPLIED' });
    // Another seller cannot reply; nobody can after 72 hours.
    await expect(replyToComplaint(otherSellerId, third.reportId!, { reply: 'fixed', comment: '' }, deps(HOUR))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(replyToComplaint(sellerId, third.reportId!, { reply: 'fixed', comment: '' }, deps(72 * HOUR))).rejects.toMatchObject({ code: 'REPLY_CLOSED' });

    // «Исправил» counts at once; «Не согласен» waits; silence counts after 72 hours.
    const afterReplies = await listSellerComplaints(sellerId, deps(3 * HOUR));
    const byId = new Map(afterReplies.complaints.map((c) => [c.id, c]));
    expect(byId.get(first.reportId!)).toMatchObject({ state: 'replied', counted: true, reply: { kind: 'fixed' } });
    expect(byId.get(second.reportId!)).toMatchObject({ state: 'replied', counted: false, awaitingOperator: true, reply: { kind: 'disagree' } });
    expect(byId.get(third.reportId!)).toMatchObject({ state: 'awaiting', counted: false });
    const later = await listSellerComplaints(sellerId, deps(73 * HOUR));
    expect(later.complaints.find((c) => c.id === third.reportId)).toMatchObject({ state: 'expired', counted: true });

    // The operator sees the dispute first, with the seller's reply; keeping the card rejects the complaint.
    const page = await listReports('open', 0, deps());
    const ours = page.rows.filter((r) => [first.reportId, second.reportId, third.reportId].includes(r.id));
    expect(page.rows[0]!.id).toBe(second.reportId);
    expect(ours.find((r) => r.id === second.reportId)!.disputed).toBe(true);
    const report = await loadReport(second.reportId!, deps(4 * HOUR));
    expect(report.sellerReply).toMatchObject({ kind: 'disagree', comment: 'Товар был' });
    expect(report.rating).toEqual({ countable: true, excluded: false, visitSignal: true });
    await resolveReport(operatorUser, second.reportId!, { token: report.current!.token, disposition: 'no_action', reason: null, sellerComment: '', rationale: 'Товар на месте' }, deps(4 * HOUR));
    const decided = await listSellerComplaints(sellerId, deps(5 * HOUR));
    expect(decided.complaints.find((c) => c.id === second.reportId)!.counted).toBe(false);

    // PO 10.12: «Не согласен» against a buyer without a route or contact tap is settled without the operator.
    const fourth = await answer(buyers[3]!, offer, 'problem', { ms: 5 * HOUR });
    await replyToComplaint(sellerId, fourth.reportId!, { reply: 'disagree', comment: '' }, deps(6 * HOUR));
    expect((await listSellerComplaints(sellerId, deps(7 * HOUR))).complaints.find((c) => c.id === fourth.reportId))
      .toMatchObject({ counted: false, awaitingOperator: false, autoRejected: true });
    expect((await listReports('open', 0, deps(7 * HOUR))).rows.find((r) => r.id === fourth.reportId)!.disputed).toBe(false);

    // Immutable reply record.
    await expect(conn.pool.query("UPDATE offer_report_seller_replies SET reply='fixed' WHERE report_id=$1", [second.reportId])).rejects.toThrow(/immutable/);
  });

  it('serves the seller complaints API only to the signed-in seller and validates replies', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'API жалоб');
    const problem = await answer(buyers[0]!, offer, 'problem');
    const guest = await complaintsRoute(new NextRequest('http://localhost/api/seller/complaints'));
    expect(guest.status).toBe(401);
    const ok = await complaintsRoute(new NextRequest('http://localhost/api/seller/complaints', { headers: { cookie: `${SESSION_COOKIE_NAME}=${sellerSession}` } }));
    expect(ok.status).toBe(200);
    const body = await ok.json() as { complaints: Array<Record<string, unknown>> };
    expect(Object.keys(body.complaints[0]!).sort()).toEqual(['at', 'autoRejected', 'awaitingOperator', 'cardId', 'counted', 'deadline', 'id', 'locationName', 'reason', 'reply', 'state', 'title']);
    const ownedCard = (await conn.pool.query('SELECT card_id FROM offers WHERE id=$1', [offer.offerId])).rows[0]?.card_id as string;
    expect(body.complaints[0]!.cardId).toBe(ownedCard);
    expect((await listSellerComplaints(otherSellerId, deps())).complaints).toEqual([]);
    // If the offer no longer belongs to the seller, cardId falls back to null without leaking another seller's card.
    const movedOffer = await publishOffer(sellerUser, locationId, 'Чужая карточка');
    const movedProblem = await answer(buyers[1]!, movedOffer, 'problem', { ms: HOUR });
    await conn.pool.query('UPDATE offers SET seller_id=$1, location_id=$2 WHERE id=$3', [otherSellerId, otherLocationId, movedOffer.offerId]);
    const afterMove = await listSellerComplaints(sellerId, deps(2 * HOUR));
    expect(afterMove.complaints.find((c) => c.id === movedProblem.reportId)?.cardId).toBeNull();
    const reply = (payload: unknown, origin?: string) => replyRoute(new NextRequest(`http://localhost/api/seller/complaints/${problem.reportId}/reply`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE_NAME}=${sellerSession}`, ...(origin ? { origin } : {}) },
      body: JSON.stringify(payload),
    }), { params: Promise.resolve({ id: problem.reportId! }) });
    expect((await reply({ reply: 'fixed' }, 'https://evil.invalid')).status).toBe(403);
    expect((await reply({ reply: 'maybe' })).status).toBe(400);
    expect((await reply({ reply: 'fixed', extra: 1 })).status).toBe(400);
    expect((await reply({ reply: 'disagree', comment: 'Был товар' })).status).toBe(200);
    process.env.BUYER_REPORTS_LOCAL_TESTING = '0';
    try {
      expect((await complaintsRoute(new NextRequest('http://localhost/api/seller/complaints', { headers: { cookie: `${SESSION_COOKIE_NAME}=${sellerSession}` } }))).status).toBe(404);
    } finally {
      process.env.BUYER_REPORTS_LOCAL_TESTING = '1';
    }
  });

  it('PO 10.12: a first burst settles by itself after 14 days, a repeated one goes to the operator', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Накрутка');
    const otherOffer = await publishOffer(otherSellerUser, otherLocationId, 'Другой продавец');
    // buyers[0] also rates another seller: it looks like a real buyer.
    await answer(buyers[0]!, otherOffer, 'matched');
    for (const buyer of buyers.slice(0, 4)) await answer(buyer, offer, 'matched');
    expect(await conn.pool.query('SELECT 1 FROM seller_rating_flags WHERE seller_id=$1', [sellerId])).toHaveProperty('rowCount', 0);
    await answer(buyers[4]!, offer, 'matched');
    await answer(buyers[5]!, offer, 'matched', { ms: HOUR });
    expect(await conn.pool.query("SELECT 1 FROM seller_rating_flags WHERE seller_id=$1 AND kind='burst' AND resolved_at IS NULL", [sellerId])).toHaveProperty('rowCount', 1);
    // The first anomaly does not reach the operator; the held answers stay out meanwhile.
    expect((await listRatingFlags(deps(2 * HOUR))).filter((f) => f.sellerId === sellerId)).toHaveLength(0);
    expect((await sellerRatingOf(conn.db, sellerId, at(2 * HOUR)())).count).toBe(0);
    // After 14 days only the buyer who looks real counts; the others keep weight 0.
    expect((await sellerRatingOf(conn.db, sellerId, at(15 * DAY)())).count).toBe(1);

    // A second burst 20 days later: the first record expires by itself, the new one goes to the operator.
    const offer2 = await publishOffer(sellerUser, locationId, 'Накрутка 2', 20 * DAY);
    for (const buyer of buyers.slice(1, 6)) await answer(buyer, offer2, 'matched', { ms: 20 * DAY });
    const expired = await conn.pool.query("SELECT resolution, resolved_by_user_id FROM seller_rating_flags WHERE seller_id=$1 AND kind='burst' AND resolved_at IS NOT NULL", [sellerId]);
    expect(expired.rows).toEqual([{ resolution: 'expired', resolved_by_user_id: null }]);
    const flags = (await listRatingFlags(deps(20 * DAY + HOUR))).filter((f) => f.sellerId === sellerId);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ kind: 'burst', sellerName: 'Продавец рейтинга' });
    expect(flags[0]!.held).toHaveLength(5);

    await expect(resolveRatingFlag(operatorUser, { sellerId, kind: 'burst', resolution: 'exclude', rationale: '' }, deps(20 * DAY + HOUR))).rejects.toBeTruthy();
    await resolveRatingFlag(operatorUser, { sellerId, kind: 'burst', resolution: 'count', rationale: '' }, deps(20 * DAY + HOUR));
    expect(await sellerRatingOf(conn.db, sellerId, at(20 * DAY + HOUR)())).toEqual({ count: 6, matchedCount: 6, sharePercent: 100, shown: true });
    await expect(resolveRatingFlag(operatorUser, { sellerId, kind: 'burst', resolution: 'count', rationale: '' }, deps(20 * DAY + HOUR))).rejects.toMatchObject({ code: 'FLAG_NOT_OPEN' });
  });

  it('holds answers from accounts younger than a day and can exclude them with a reason', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Новые аккаунты');
    await conn.pool.query('UPDATE users SET created_at=$1 WHERE id = ANY($2::uuid[])', [new Date(T.getTime() - HOUR), buyers.slice(0, 3)]);
    await answer(buyers[0]!, offer, 'matched');
    await answer(buyers[1]!, offer, 'matched');
    await answer(buyers[2]!, offer, 'matched');
    await answer(buyers[3]!, offer, 'matched');
    // A first record is not shown to the operator, the answers stay out and without signs of a real buyer never count.
    expect((await listRatingFlags(deps(HOUR))).filter((f) => f.sellerId === sellerId)).toHaveLength(0);
    expect((await sellerRatingOf(conn.db, sellerId, at(HOUR)())).count).toBe(1);
    expect((await sellerRatingOf(conn.db, sellerId, at(15 * DAY)())).count).toBe(1);
    const held = await conn.pool.query('SELECT count(*)::int AS n FROM visit_outcomes WHERE seller_id=$1 AND rating_hold_flag_id IS NOT NULL', [sellerId]);
    expect(held.rows[0].n).toBe(3);
    // The operator decision still works on such a record (for example from a later repeat).
    await resolveRatingFlag(operatorUser, { sellerId, kind: 'new_accounts', resolution: 'exclude', rationale: 'Аккаунты созданы подряд' }, deps(HOUR));
    expect((await sellerRatingOf(conn.db, sellerId, at(HOUR)())).count).toBe(1);
    const exclusions = await conn.pool.query('SELECT count(*)::int AS n FROM visit_outcome_rating_exclusions e JOIN visit_outcomes v ON v.id=e.outcome_id WHERE v.seller_id=$1', [sellerId]);
    expect(exclusions.rows[0].n).toBe(3);
  });

  it('PO 10.12: 3 counted complaints only ask the seller to check the cards; the operator sees 5, until reviewed', async () => {
    const offer = await publishOffer(sellerUser, locationId, 'Порог жалоб');
    const problems = [];
    for (const buyer of buyers.slice(0, 3)) problems.push(await answer(buyer, offer, 'problem'));
    for (const buyer of buyers.slice(3, 5)) problems.push(await answer(buyer, offer, 'problem', { ms: 48 * HOUR }));
    expect((await listSellerComplaints(sellerId, deps(HOUR))).checkCards).toBeNull();
    // 3 counted without visit signals: the seller is told, the operator is not.
    expect((await listRatingFlags(deps(73 * HOUR))).filter((f) => f.sellerId === sellerId)).toHaveLength(0);
    expect((await listSellerComplaints(sellerId, deps(73 * HOUR))).checkCards).toBe(3);
    // 5 counted: the operator sees the seller.
    const flags = (await listRatingFlags(deps(121 * HOUR))).filter((f) => f.sellerId === sellerId);
    expect(flags).toMatchObject([{ kind: 'complaints', complaints: 5 }]);
    await resolveRatingFlag(operatorUser, { sellerId, kind: 'complaints', resolution: 'reviewed', rationale: '' }, deps(122 * HOUR));
    expect((await listRatingFlags(deps(122 * HOUR))).filter((f) => f.sellerId === sellerId)).toHaveLength(0);

    await excludeComplaintFromRating(operatorUser, problems[0]!.reportId!, 'Ошибочная жалоба', deps(123 * HOUR));
    await expect(excludeComplaintFromRating(operatorUser, problems[0]!.reportId!, 'Ещё раз', deps(123 * HOUR))).rejects.toMatchObject({ code: 'ALREADY_EXCLUDED' });
    expect((await loadReport(problems[0]!.reportId!, deps(123 * HOUR))).rating).toEqual({ countable: true, excluded: true, visitSignal: false });
    expect((await sellerRatingOf(conn.db, sellerId, at(123 * HOUR)())).count).toBe(4);
  });
});
