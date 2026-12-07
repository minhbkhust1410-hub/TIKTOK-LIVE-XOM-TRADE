// Viewer engagement engine: 3-min Candle Duel, Free Hall Progression,
// Community Heart Milestones, FOMO HUD state, and Live Gold Price Crowd Pulse.

function foldText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}

export function detectCandleDuelSide(text) {
  const clean = foldText(text);
  if (!clean) return null;
  if (/^\s*[mx]\s*$/.test(clean) || /\b(xanh|mua|buy|long|tang|len|green|moon)\b/.test(clean)) {
    return 'green';
  }
  if (/^\s*[bd]\s*$/.test(clean) || /\b(do|ban|sell|short|giam|xuong|red|sap)\b/.test(clean)) {
    return 'red';
  }
  return null;
}

function resolveFreeTitle(stat) {
  if (!stat) return '';
  if (stat.streak >= 3) return '👑 Thánh Nến';
  if (stat.streak === 2) return '🔥 Chuỗi 2';
  if (stat.hearts >= 50) return '💎 Tay Tim Vàng';
  if (stat.hearts >= 20) return '💛 Nhiệt Huyết';
  return '';
}

export class EngagementEngine {
  constructor(options = {}) {
    this.roundDurationMs = Math.max(15000, Number(options.roundDurationMs) || 180000);
    this.milestoneStep = Math.max(10, Number(options.milestoneStep) || 100);
    this.pulseCooldownMs = Math.max(5000, Number(options.pulseCooldownMs) || 75000);
    this.pulseThresholdUsd = Math.max(0.2, Number(options.pulseThresholdUsd) || 1.2);

    this.userStats = new Map();
    this.priceSamples = [];
    this.lastPulseAt = 0;
    this.lastPulse = null;
    this.lastDuelResult = null;
    this.duelRoundNumber = 0;

    this.hearts = {
      total: 0,
      nextTarget: this.milestoneStep,
      recentByUser: new Map()
    };

    this.duel = this._createRound(Number(options.initialPrice) || 3540.0, Date.now());
  }

  _touchUserStat(userId, name, avatar) {
    const uid = String(userId || '').trim();
    if (!uid) return null;
    let stat = this.userStats.get(uid);
    if (!stat) {
      if (this.userStats.size >= 400) {
        this.userStats.delete(this.userStats.keys().next().value);
      }
      stat = { userId: uid, name: name || 'Trader', avatar: avatar || '', streak: 0, lossStreak: 0, wins: 0, misses: 0, hearts: 0 };
      this.userStats.set(uid, stat);
    }
    if (name) stat.name = name;
    if (avatar) stat.avatar = avatar;
    return stat;
  }

  _createRound(openPrice, now = Date.now()) {
    this.duelRoundNumber += 1;
    return {
      roundId: `duel_${this.duelRoundNumber}_${now.toString(36)}`,
      roundNumber: this.duelRoundNumber,
      openPrice: Number((Number(openPrice) || 3540).toFixed(2)),
      startedAt: now,
      endsAt: now + this.roundDurationMs,
      greenVotes: new Map(),
      redVotes: new Map()
    };
  }

  syncOpenPriceIfEmpty(livePrice) {
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    if (this.duel.greenVotes.size === 0 && this.duel.redVotes.size === 0 && (Date.now() - this.duel.startedAt < 10000)) {
      this.duel.openPrice = Number(livePrice.toFixed(2));
    }
  }

  voteDuel(userId, name, avatar, side, livePrice = null, now = Date.now()) {
    if (side !== 'green' && side !== 'red') return null;
    const uid = String(userId || name || 'guest');
    this._touchUserStat(uid, name, avatar);
    if (Number.isFinite(livePrice) && livePrice > 0) {
      this.syncOpenPriceIfEmpty(livePrice);
    }

    this.duel.greenVotes.delete(uid);
    this.duel.redVotes.delete(uid);
    const entry = { userId: uid, name: name || 'Khán giả', avatar: avatar || '', side, ts: now };
    if (side === 'green') this.duel.greenVotes.set(uid, entry);
    else this.duel.redVotes.set(uid, entry);

    return {
      ok: true,
      side,
      userId: uid,
      name: entry.name,
      duel: this.getDuelState(livePrice, now)
    };
  }

  shouldSettleDuel(now = Date.now()) {
    return now >= this.duel.endsAt;
  }

  settleDuel(closePriceInput = null, now = Date.now()) {
    const open = this.duel.openPrice;
    const rawClose = Number(closePriceInput);
    const close = Number.isFinite(rawClose) && rawClose > 0 ? Number(rawClose.toFixed(2)) : open;
    const diff = Number((close - open).toFixed(2));
    const outcome = Math.abs(diff) < 0.01 ? 'draw' : diff > 0 ? 'green' : 'red';

    const greenList = [...this.duel.greenVotes.values()];
    const redList = [...this.duel.redVotes.values()];

    const winners = [];
    const losers = [];

    const applySideOutcome = (voters, voterSide) => {
      for (const v of voters) {
        const stat = this._touchUserStat(v.userId, v.name, v.avatar);
        if (!stat) continue;
        if (outcome === 'draw') {
          stat.wins += 1;
          winners.push({ ...v, streak: stat.streak });
        } else if (voterSide === outcome) {
          stat.streak += 1;
          stat.lossStreak = 0;
          stat.wins += 1;
          winners.push({ ...v, streak: stat.streak });
        } else {
          stat.streak = 0;
          stat.lossStreak += 1;
          stat.misses += 1;
          losers.push({ ...v, lossStreak: stat.lossStreak });
        }
      }
    };

    applySideOutcome(greenList, 'green');
    applySideOutcome(redList, 'red');

    winners.sort((a, b) => b.streak - a.streak);
    losers.sort((a, b) => b.lossStreak - a.lossStreak);

    const topWinner = winners[0] || null;
    const funnyLoser = losers[0] || null;

    const result = {
      roundId: this.duel.roundId,
      roundNumber: this.duel.roundNumber,
      outcome,
      openPrice: open,
      closePrice: close,
      diff,
      greenCount: greenList.length,
      redCount: redList.length,
      topWinner: topWinner ? { name: topWinner.name, avatar: topWinner.avatar, streak: topWinner.streak, badge: topWinner.streak >= 3 ? '👑 Thánh Nến' : '🎯 Bắt Đáy Chuẩn' } : null,
      funnyLoser: funnyLoser ? { name: funnyLoser.name, avatar: funnyLoser.avatar, lossStreak: funnyLoser.lossStreak, badge: '🧯 Thánh Ngược Sóng' } : null,
      timestamp: now
    };

    this.lastDuelResult = result;
    this.duel = this._createRound(close, now);
    return result;
  }

  recordHearts(userId, nickname, avatar, count = 1, now = Date.now()) {
    const qty = Math.max(1, Math.min(500, Math.floor(Number(count) || 1)));
    const uid = String(userId || nickname || 'viewer');
    const name = nickname || 'Khán giả';

    const stat = this._touchUserStat(uid, name, avatar);
    if (stat) stat.hearts += qty;

    this.hearts.total += qty;
    const prev = this.hearts.recentByUser.get(uid) || { userId: uid, name, avatar: avatar || '', count: 0, ts: now };
    if (this.hearts.recentByUser.size >= 200 && !this.hearts.recentByUser.has(uid)) {
      this.hearts.recentByUser.delete(this.hearts.recentByUser.keys().next().value);
    }
    this.hearts.recentByUser.set(uid, {
      userId: uid,
      name,
      avatar: avatar || prev.avatar,
      count: prev.count + qty,
      ts: now
    });

    let milestoneHit = null;
    if (this.hearts.total >= this.hearts.nextTarget) {
      const milestone = this.hearts.nextTarget;
      while (this.hearts.nextTarget <= this.hearts.total) {
        this.hearts.nextTarget += this.milestoneStep;
      }
      const topTappers = [...this.hearts.recentByUser.values()]
        .sort((a, b) => b.count - a.count || b.ts - a.ts)
        .slice(0, 3);
      // Reset per-round tap counters after spotlighting top heart contributors
      this.hearts.recentByUser.clear();
      milestoneHit = {
        milestone,
        totalLikes: this.hearts.total,
        nextTarget: this.hearts.nextTarget,
        topTappers,
        timestamp: now
      };
    }

    return milestoneHit;
  }

  triggerSyntheticHeartMilestone(now = Date.now()) {
    const needed = Math.max(1, this.hearts.nextTarget - this.hearts.total);
    return this.recordHearts('community_burst', 'Cộng Đồng Xóm Trade', '', needed, now);
  }

  evaluatePricePulse(goldSpot, activeTraders = [], now = Date.now(), forceKind = null) {
    const rawPrice = Number(goldSpot?.price || this.duel?.openPrice || 3540);
    const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Number(rawPrice.toFixed(2)) : 3540;

    this.priceSamples.push({ price, ts: now });
    const cutoff = now - 120000;
    while (this.priceSamples.length > 0 && this.priceSamples[0].ts < cutoff) {
      this.priceSamples.shift();
    }

    if (!forceKind && now - this.lastPulseAt < this.pulseCooldownMs) {
      return null;
    }

    const trader = activeTraders.length
      ? activeTraders[Math.floor(Math.random() * activeTraders.length)]
      : 'anh em hàng 1';

    let kind = forceKind;
    let delta = 0;

    if (!kind) {
      const recentWindow = this.priceSamples.filter(s => s.ts >= now - 75000);
      if (recentWindow.length >= 2) {
        const baseline = recentWindow[0].price;
        delta = Number((price - baseline).toFixed(2));
        if (delta >= this.pulseThresholdUsd) kind = 'spike-up';
        else if (delta <= -this.pulseThresholdUsd) kind = 'drop-down';
      }
      if (!kind && this.priceSamples.length >= 6 && (now - this.priceSamples[0].ts) >= 90000 && (now - this.lastPulseAt >= 120000)) {
        const prices = this.priceSamples.map(s => s.price);
        const range = Math.max(...prices) - Math.min(...prices);
        if (range <= 0.35) kind = 'flat-sleep';
      }
    } else {
      delta = kind === 'spike-up' ? 2.4 : kind === 'drop-down' ? -2.4 : 0.1;
    }

    if (!kind) return null;

    this.lastPulseAt = now;
    const priceStr = price.toFixed(2);
    const absDelta = Math.abs(delta).toFixed(2);

    const presets = {
      'spike-up': {
        mood: 'celebrate',
        speech: `Ối giời ơi Vàng vừa phi dựng cột tăng ${absDelta} đô lên ${priceStr} rồi, ${trader} cười tít mắt kìa!`,
        headline: `🚀 VÀNG BẬT TĂNG +$${absDelta} → $${priceStr} · ${trader.toUpperCase()} GỌI TÊN CỘT XANH!`,
        crowdLines: ['Tên lửa rồi anh em ơi!', `Lên ${priceStr} rồi húc tiếp!`, 'Cụ Bò gáy vang xóm!', 'Chốt lời hay gồng tiếp?!']
      },
      'drop-down': {
        mood: 'panic',
        speech: `Báo động đỏ! Vàng vừa tụt ${absDelta} đô về ${priceStr}, ${trader} mau đội mũ bảo hiểm giữ chắc stop loss!`,
        headline: `📉 VÀNG RƠI NHANH -$${absDelta} VỀ $${priceStr} · HỘI GỒNG BUY RUN TAY!`,
        crowdLines: ['Rút phích modem mau!', `Về ${priceStr} rồi trời ơi!`, 'Đặt SL chưa ông ơi?!', 'Bắt dao rơi đứt tay nha!']
      },
      'flat-sleep': {
        mood: 'social',
        speech: `Vàng đi ngang quanh mốc ${priceStr} ru ngủ cả xóm rồi, anh em thả tim gọi Cá Mập dậy đi nào!`,
        headline: `😴 VÀNG SIDEWAY QUANH $${priceStr} · THẢ TIM ĐÁNH THỨC CÁ MẬP!`,
        crowdLines: ['Ngủ gật trên ghế luôn rồi!', 'Thả tim kéo sóng đi cả nhà!', 'Chờ cây M5 bứt phá!', 'Uống ngụm trà đá chờ biến!']
      }
    };

    const p = presets[kind] || presets['spike-up'];
    const payload = {
      kind,
      price,
      delta,
      trader,
      mood: p.mood,
      speech: p.speech,
      headline: p.headline,
      crowdLines: p.crowdLines,
      timestamp: now
    };
    this.lastPulse = payload;
    return payload;
  }

  getDuelState(livePrice = null, now = Date.now()) {
    const timeLeftSec = Math.max(0, Math.ceil((this.duel.endsAt - now) / 1000));
    const cur = Number.isFinite(livePrice) && livePrice > 0 ? Number(livePrice.toFixed(2)) : this.duel.openPrice;
    return {
      roundId: this.duel.roundId,
      roundNumber: this.duel.roundNumber,
      openPrice: this.duel.openPrice,
      currentPrice: cur,
      diff: Number((cur - this.duel.openPrice).toFixed(2)),
      greenCount: this.duel.greenVotes.size,
      redCount: this.duel.redVotes.size,
      timeLeftSec,
      durationSec: Math.round(this.roundDurationMs / 1000)
    };
  }

  getUserBadgesSnapshot() {
    const out = {};
    for (const [uid, stat] of this.userStats.entries()) {
      const freeTitle = resolveFreeTitle(stat);
      if (freeTitle || stat.streak > 0 || stat.wins > 0) {
        out[uid] = {
          streak: stat.streak,
          wins: stat.wins,
          hearts: stat.hearts,
          freeTitle
        };
      }
    }
    return out;
  }

  getState(nextComedyAt = null, livePrice = null, now = Date.now()) {
    const heartsLeft = Math.max(0, this.hearts.nextTarget - this.hearts.total);
    const nextComedySec = Number.isFinite(nextComedyAt) ? Math.max(0, Math.ceil((nextComedyAt - now) / 1000)) : null;
    return {
      duel: this.getDuelState(livePrice, now),
      hearts: {
        total: this.hearts.total,
        nextTarget: this.hearts.nextTarget,
        left: heartsLeft,
        step: this.milestoneStep
      },
      nextComedySec,
      userBadges: this.getUserBadgesSnapshot(),
      lastDuelResult: this.lastDuelResult,
      lastPulse: this.lastPulse
    };
  }
}
