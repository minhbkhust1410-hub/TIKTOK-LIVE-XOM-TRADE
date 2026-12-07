// Order nhạc bằng quà, kiểu "donate chọn bài" của streamer.
// Người xem chỉ được chọn bài trong thư viện nhạc có giấy phép của tool,
// không bao giờ phát một đường link bất kỳ.
//
// Cách order (hai thứ tự đều được, cách nhau tối đa ORDER_WINDOW_MS):
//   1. Bình luận "order 12" (hoặc "oder 12", "bai 12", "nhac 12", "#12", "order sneaky snitch")
//   2. Tặng quà tổng >= minCoins xu
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { playlistTracks, youtubeId, MUSIC_GENRE_IDS } from '../public/js/music-player.js';

export const ORDER_WINDOW_MS = 3 * 60_000;
export const ORDER_MAX_PLAY_MS = 12 * 60_000;
export const DEFAULT_MUSIC_ORDER = { enabled: false, minCoins: 10, maxQueue: 10, perUserMax: 2, volume: 0.8 };

const fold = v => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();

export function normalizeMusicOrderConfig(input = {}) {
  const n = (v, d, min, max) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : d;
  return {
    enabled: input?.enabled === true,
    minCoins: Math.round(n(input?.minCoins, DEFAULT_MUSIC_ORDER.minCoins, 1, 100000)),
    maxQueue: Math.round(n(input?.maxQueue, DEFAULT_MUSIC_ORDER.maxQueue, 1, 50)),
    perUserMax: Math.round(n(input?.perUserMax, DEFAULT_MUSIC_ORDER.perUserMax, 1, 10)),
    volume: n(input?.volume, DEFAULT_MUSIC_ORDER.volume, 0, 1)
  };
}

// Show ca nhạc: ~70% thời gian phát bài show (YouTube), ~30% nhạc nền.
export function normalizeShowConfig(input = {}) {
  const n = (v, d, min, max) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : d;
  return {
    enabled: input?.enabled === true,
    ratio: n(input?.ratio, .7, .3, .95),
    blockSize: Math.round(n(input?.blockSize, 3, 1, 10)),
    volume: n(input?.volume, .8, 0, 1)
  };
}

const clean = (v, max) => String(v ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, max);
export function normalizeShowSongs(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list.slice(0, 500)) {
    const videoId = youtubeId(item?.videoId || item?.url);
    if (!videoId || seen.has(videoId)) continue;
    seen.add(videoId);
    out.push({
      videoId,
      title: clean(item.title, 120) || `YouTube ${videoId}`,
      artist: clean(item.artist, 80),
      genre: MUSIC_GENRE_IDS.includes(item.genre) ? item.genre : 'khac'
    });
  }
  return out;
}

export const showTrack = song => ({ file: `yt:${song.videoId}`, videoId: song.videoId, source: 'youtube', title: song.title, artist: song.artist, genre: song.genre, url: '' });

// Thực đơn nhạc: mỗi bài một mã số cố định theo thứ tự thư viện.
// Bài show (YouTube) đứng đầu thực đơn, sau đó tới nhạc trong thư viện.
export function buildMenu(tracks = [], showSongs = []) {
  const items = [...normalizeShowSongs(showSongs).map(showTrack), ...playlistTracks(tracks)];
  return items.map((t, i) => ({
    code: i + 1, file: t.file, title: t.title, url: t.url || '', videoId: t.videoId || '', source: t.source || 'file',
    genre: t.genre || 'khac', artist: t.artist || '', license: t.license || ''
  }));
}

// Trả về { code } hoặc { query } nếu bình luận là một lệnh order, ngược lại null.
export function parseOrderComment(comment) {
  const text = fold(comment);
  if (!text) return null;
  const byCode = text.match(/^(?:order|oder|od|bai|nhac|song|#)\s*#?\s*(\d{1,3})\b/) || text.match(/^#(\d{1,3})\b/);
  if (byCode) return { code: Number(byCode[1]) };
  const byName = text.match(/^(?:order|oder)\s+(.{3,60})$/);
  if (byName) return { query: byName[1].trim() };
  return null;
}

export function findTrack(menu, request) {
  if (!request) return null;
  if (request.code) return menu.find(t => t.code === request.code) || null;
  const q = fold(request.query);
  return menu.find(t => fold(t.title) === q) || menu.find(t => fold(t.title).includes(q)) || null;
}

export class MusicOrderBook extends EventEmitter {
  constructor({ getConfig, getTracks, getShowSongs, now = Date.now } = {}) {
    super();
    this.getShowSongs = getShowSongs || (() => []);
    this.getConfig = getConfig || (() => DEFAULT_MUSIC_ORDER);
    this.getTracks = getTracks || (() => []);
    this.now = now;
    this.queue = [];
    this.current = null;
    this.pending = new Map(); // userKey -> { track, at, nickname }
    this.credit = new Map(); // userKey -> { coins, at }
    this.lastNotice = null;
  }

  get config() { return normalizeMusicOrderConfig(this.getConfig()); }
  menu() { return buildMenu(this.getTracks(), this.getShowSongs()); }

  notice(kind, data) {
    this.lastNotice = { id: randomUUID(), kind, at: this.now(), ...data };
    this.emit('notice', this.lastNotice);
  }

  prune() {
    const now = this.now();
    for (const [k, v] of this.pending) if (now - v.at > ORDER_WINDOW_MS) this.pending.delete(k);
    for (const [k, v] of this.credit) if (now - v.at > ORDER_WINDOW_MS) this.credit.delete(k);
    if (this.current && now - this.current.startedAt > ORDER_MAX_PLAY_MS) this.finish(this.current.id, 'timeout');
  }

  handleComment(e) {
    const cfg = this.config;
    if (!cfg.enabled || e?.kind !== 'comment') return null;
    const request = parseOrderComment(e.comment);
    if (!request) return null;
    this.prune();
    const menu = this.menu();
    const track = findTrack(menu, request);
    const who = { userId: String(e.userId || e.nickname || ''), nickname: e.nickname || 'Khách', avatar: e.avatar || '' };
    if (!track) {
      this.notice('not-found', { ...who, request: request.code ? `#${request.code}` : request.query, menuSize: menu.length });
      return { status: 'not-found' };
    }
    const key = who.userId;
    const credit = this.credit.get(key);
    if (credit && credit.coins >= cfg.minCoins) {
      this.credit.delete(key);
      return this.enqueue(who, track, credit.coins);
    }
    this.pending.set(key, { track, at: this.now(), nickname: who.nickname });
    this.notice('need-gift', { ...who, track: { code: track.code, title: track.title }, minCoins: cfg.minCoins, have: credit?.coins || 0 });
    return { status: 'need-gift' };
  }

  handleGift(e) {
    const cfg = this.config;
    if (!cfg.enabled || e?.kind !== 'gift') return null;
    const coins = Number(e.coins || 0) * Number(e.quantity || 1);
    if (!(coins > 0)) return null;
    this.prune();
    const key = String(e.userId || e.nickname || '');
    const who = { userId: key, nickname: e.nickname || 'Khách', avatar: e.avatar || '' };
    const credit = this.credit.get(key) || { coins: 0, at: this.now() };
    credit.coins += coins; credit.at = this.now();
    const pending = this.pending.get(key);
    if (pending && credit.coins >= cfg.minCoins) {
      this.pending.delete(key);
      this.credit.delete(key);
      return this.enqueue(who, pending.track, credit.coins);
    }
    this.credit.set(key, credit);
    return { status: pending ? 'need-more' : 'credit' };
  }

  enqueue(who, track, coins) {
    const cfg = this.config;
    const mine = this.queue.filter(o => o.userId === who.userId).length + (this.current?.userId === who.userId ? 1 : 0);
    if (mine >= cfg.perUserMax) { this.notice('user-limit', { ...who, track: { code: track.code, title: track.title } }); return { status: 'user-limit' }; }
    if (this.queue.length >= cfg.maxQueue) { this.notice('queue-full', { ...who, track: { code: track.code, title: track.title } }); return { status: 'queue-full' }; }
    const order = { id: randomUUID(), ...who, coins, at: this.now(), code: track.code, file: track.file, title: track.title, url: track.url, videoId: track.videoId, source: track.source, genre: track.genre, artist: track.artist, license: track.license };
    // Ai tặng nhiều xu hơn được xếp trước, cùng mức thì ai đến trước phát trước.
    const index = this.queue.findIndex(o => o.coins < order.coins);
    if (index === -1) this.queue.push(order); else this.queue.splice(index, 0, order);
    this.notice('queued', { ...who, track: { code: track.code, title: track.title }, position: this.queue.indexOf(order) + 1 + (this.current ? 1 : 0) });
    this.pump();
    this.emit('change');
    return { status: 'queued', order };
  }

  pump() {
    if (this.current || !this.queue.length) return;
    this.current = { ...this.queue.shift(), startedAt: this.now() };
    this.emit('change');
  }

  finish(id, status = 'ended') {
    if (!this.current || (id && this.current.id !== id)) return false;
    this.current = null;
    this.emit('finished', { id, status });
    this.pump();
    this.emit('change');
    return true;
  }

  remove(id) {
    const before = this.queue.length;
    this.queue = this.queue.filter(o => o.id !== id);
    if (this.queue.length !== before) this.emit('change');
    return this.queue.length !== before;
  }

  clear() {
    this.queue = []; this.pending.clear(); this.credit.clear();
    if (this.current) this.finish(this.current.id, 'cleared'); else this.emit('change');
  }

  // Thêm bài thử từ admin, không cần quà.
  addManual(code, nickname = 'Streamer') {
    const track = this.menu().find(t => t.code === Number(code));
    if (!track) throw new Error('Không có bài với mã này.');
    return this.enqueue({ userId: `admin:${randomUUID()}`, nickname, avatar: '' }, track, 0);
  }

  snapshot() {
    const cfg = this.config;
    return { enabled: cfg.enabled, minCoins: cfg.minCoins, maxQueue: cfg.maxQueue, volume: cfg.volume, current: this.current, queue: this.queue, notice: this.lastNotice };
  }
}
