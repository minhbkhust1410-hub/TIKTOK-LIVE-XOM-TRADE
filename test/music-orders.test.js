import test from 'node:test';
import assert from 'node:assert/strict';
import { MusicOrderBook, parseOrderComment, buildMenu, normalizeMusicOrderConfig } from '../src/music-orders.js';

const big = 5_000_000;
const tracks = [
  { file: 'music/a.mp3', url: '/a', title: 'Raving Energy', genre: 'remix-edm', artist: 'Kevin MacLeod', license: 'CC BY 4.0', size: big },
  { file: 'music/b.mp3', url: '/b', title: 'Sneaky Snitch', genre: 'funk-jazz', artist: 'Kevin MacLeod', license: 'CC BY 4.0', size: big },
  { file: 'music/stub.mp3', url: '/s', title: 'Stub', size: 1000 },
  { file: 'music/c.mp3', url: '/c', title: 'Carefree', genre: 'pop-vui', size: big }
];

function book(extra = {}) {
  let t = 1_000_000;
  const cfg = { enabled: true, minCoins: 10, maxQueue: 3, perUserMax: 2, ...extra };
  const b = new MusicOrderBook({ getConfig: () => cfg, getTracks: () => tracks, now: () => t });
  b.advance = ms => { t += ms; };
  return b;
}
const comment = (userId, text) => ({ kind: 'comment', userId, nickname: userId, comment: text });
const gift = (userId, coins, quantity = 1) => ({ kind: 'gift', userId, nickname: userId, coins, quantity });

test('order commands are parsed from Vietnamese-style comments', () => {
  assert.deepEqual(parseOrderComment('order 12'), { code: 12 });
  assert.deepEqual(parseOrderComment('Oder 3 nha'), { code: 3 });
  assert.deepEqual(parseOrderComment('bài 7'), { code: 7 });
  assert.deepEqual(parseOrderComment('#5'), { code: 5 });
  assert.deepEqual(parseOrderComment('order sneaky snitch'), { query: 'sneaky snitch' });
  assert.equal(parseOrderComment('vàng lên rồi'), null);
  assert.equal(parseOrderComment('gồng lệnh tất thắng'), null);
});

test('menu numbers only playable tracks, without placeholders', () => {
  assert.deepEqual(buildMenu(tracks).map(t => [t.code, t.title]), [[1, 'Raving Energy'], [2, 'Sneaky Snitch'], [3, 'Carefree']]);
});

test('comment then gift queues the order; gift then comment works too', () => {
  const b = book();
  assert.equal(b.handleComment(comment('an', 'order 2')).status, 'need-gift');
  assert.equal(b.handleGift(gift('an', 5)).status, 'need-more');
  const r = b.handleGift(gift('an', 1, 5));
  assert.equal(r.status, 'queued');
  assert.equal(b.current.title, 'Sneaky Snitch');
  assert.equal(b.current.coins, 10);
  assert.equal(b.handleGift(gift('binh', 20)).status, 'credit');
  assert.equal(b.handleComment(comment('binh', 'order carefree')).status, 'queued');
  assert.deepEqual(b.queue.map(o => o.title), ['Carefree']);
});

test('bigger gifts go first, per-user and queue limits hold, finish advances', () => {
  const b = book();
  b.handleGift(gift('a', 10)); b.handleComment(comment('a', 'order 1')); // đang phát
  b.handleGift(gift('b', 10)); b.handleComment(comment('b', 'order 2'));
  b.handleGift(gift('c', 99)); b.handleComment(comment('c', 'order 3'));
  assert.deepEqual(b.queue.map(o => o.userId), ['c', 'b']);
  b.handleGift(gift('a', 10)); assert.equal(b.handleComment(comment('a', 'order 2')).status, 'queued');
  b.handleGift(gift('a', 10)); assert.equal(b.handleComment(comment('a', 'order 3')).status, 'user-limit');
  b.handleGift(gift('d', 10)); assert.equal(b.handleComment(comment('d', 'order 3')).status, 'queue-full');
  const first = b.current.id;
  assert.equal(b.finish('wrong-id'), false);
  assert.equal(b.finish(first), true);
  assert.equal(b.current.userId, 'c');
});

test('disabled orders ignore everything; unknown songs are reported; pending expires', () => {
  const off = book({ enabled: false });
  assert.equal(off.handleComment(comment('a', 'order 1')), null);
  const b = book();
  assert.equal(b.handleComment(comment('a', 'order 99')).status, 'not-found');
  b.handleComment(comment('a', 'order 1'));
  b.advance(4 * 60_000);
  assert.equal(b.handleGift(gift('a', 50)).status, 'credit');
  assert.equal(b.current, null);
  assert.deepEqual(normalizeMusicOrderConfig({ enabled: 'yes', minCoins: -5 }), { enabled: false, minCoins: 1, maxQueue: 10, perUserMax: 2, volume: .8 });
});

test('show songs: only YouTube links are kept, they lead the order menu, and show config is clamped', async () => {
  const { normalizeShowSongs, normalizeShowConfig } = await import('../src/music-orders.js');
  const songs = normalizeShowSongs([
    { url: 'https://www.youtube.com/watch?v=6iW3bZuKO-k&list=RDNlUMVUDiDKI&index=5', title: 'Tìm Em (ctri Remix)', artist: 'Hngle, Bảo Anh', genre: 'remix-viet' },
    { url: 'https://youtu.be/6iW3bZuKO-k', title: 'trùng' },
    { url: 'https://evil.example/watch?v=6iW3bZuKO-k', title: 'không phải YouTube' },
    { url: 'abc', title: 'hỏng' }
  ]);
  assert.deepEqual(songs, [{ videoId: '6iW3bZuKO-k', title: 'Tìm Em (ctri Remix)', artist: 'Hngle, Bảo Anh', genre: 'remix-viet' }]);
  const menu = buildMenu(tracks, songs);
  assert.equal(menu[0].source, 'youtube');
  assert.equal(menu[0].videoId, '6iW3bZuKO-k');
  assert.equal(menu[1].title, 'Raving Energy');
  assert.deepEqual(normalizeShowConfig({ enabled: true, ratio: 2, blockSize: 0 }), { enabled: true, ratio: .95, blockSize: 1, volume: .8 });
});
