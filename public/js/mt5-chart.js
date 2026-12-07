// Native HiDPI MetaTrader 5 (MT5 iOS Dark & Classic) candlestick renderer — zero TradingView dependency.

export const MT5_THEMES = Object.freeze({
  'mt5-dark': {
    name: 'MT5 iOS Dark',
    bg: '#000000',
    grid: 'rgba(255, 255, 255, 0.15)',
    axisLine: 'rgba(255, 255, 255, 0.14)',
    symbolBlue: '#4f8df9',
    text: '#e4e4e7',
    axisText: '#d4d4d8',
    muted: '#9ca3af',
    bullFill: '#26a69a',
    bullBorder: '#26a69a',
    bearFill: '#ef5350',
    bearBorder: '#ef5350',
    bidLine: 'rgba(228, 228, 231, 0.72)',
    bidBadgeBg: '#26a69a',
    askLine: 'rgba(239, 83, 80, 0.88)',
    crosshair: 'rgba(255, 255, 255, 0.45)',
    showEma: false,
    showVolume: false,
    showWatermark: false
  },
  'mt5-classic': {
    name: 'MT5 Green on Black',
    bg: '#000000',
    grid: 'rgba(255, 255, 255, 0.12)',
    axisLine: 'rgba(192, 192, 192, 0.3)',
    symbolBlue: '#34d399',
    text: '#e5e7eb',
    axisText: '#9ca3af',
    muted: '#9ca3af',
    bullFill: '#000000',
    bullBorder: '#00ff00',
    bearFill: '#ff334b',
    bearBorder: '#ff4d64',
    bidLine: '#60a5fa',
    bidBadgeBg: '#1d4ed8',
    askLine: '#ff0000',
    crosshair: 'rgba(255, 255, 255, 0.45)',
    showEma: false,
    showVolume: false,
    showWatermark: false
  }
});

const TF_LABEL = { '1': 'M1', '5': 'M5', '15': 'M15', '60': 'H1', '240': 'H4', D: 'D1' };

const PAIR_DESCRIPTIONS = {
  'OANDA:XAUUSD': 'Gold vs US Dollar',
  'FX:EURUSD': 'Euro vs US Dollar',
  'FX:GBPUSD': 'British Pound vs US Dollar',
  'FX:USDJPY': 'US Dollar vs Japanese Yen'
};

export function computeEma(candles, period) {
  if (!candles?.length) return [];
  const k = 2 / (period + 1);
  const out = new Array(candles.length);
  let ema = candles[0].close;
  out[0] = ema;
  for (let i = 1; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function formatPrice(val, decimals = 2) {
  return Number.isFinite(val) ? Number(val).toFixed(decimals) : '—';
}

function formatMt5Time(unixSec, tf) {
  try {
    const d = new Date(unixSec * 1000);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(d);
    const get = type => parts.find(p => p.type === type)?.value || '';
    if (tf === 'D') return `${get('day')} ${get('month')}`;
    return `${get('day')} ${get('month')} ${get('hour')}:${get('minute')}`;
  } catch {
    return '';
  }
}

export class Mt5ChartRenderer {
  constructor(container, options = {}) {
    this.container = container;
    this.symbol = options.symbol || 'OANDA:XAUUSD';
    this.timeframe = String(options.timeframe || '15');
    this.themeId = MT5_THEMES[options.theme] ? options.theme : 'mt5-dark';
    this.interactive = options.interactive === true;
    this.onData = typeof options.onData === 'function' ? options.onData : null;
    this.onError = typeof options.onError === 'function' ? options.onError : null;
    this.visibleBars = options.visibleBars || 64;

    this.data = null;
    this.hoverIdx = -1;
    this.hoverY = -1;
    this.pollTimer = null;
    this.destroyed = false;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'mt5-chart-canvas';
    this.canvas.style.cssText = 'width:100%;height:100%;display:block;';
    this.container.replaceChildren(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this._onResize = () => this.draw();
    this._ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(this._onResize) : null;
    this._ro?.observe(this.container);
    window.addEventListener('resize', this._onResize);

    if (this.interactive) {
      this._onMove = e => {
        const rect = this.canvas.getBoundingClientRect();
        this._handlePointer(e.clientX - rect.left, e.clientY - rect.top);
      };
      this._onLeave = () => {
        this.hoverIdx = -1;
        this.hoverY = -1;
        this.draw();
      };
      this.canvas.addEventListener('mousemove', this._onMove);
      this.canvas.addEventListener('mouseleave', this._onLeave);
    }

    this.refresh(true);
    this.pollTimer = setInterval(() => {
      if (!document.hidden && !this.destroyed) this.refresh(false);
    }, 3000);
  }

  _handlePointer(x, y) {
    if (!this._layout || !this._visible?.length) return;
    const { padL, plotW, step } = this._layout;
    if (x < padL || x > padL + plotW) {
      this.hoverIdx = -1;
      this.hoverY = -1;
    } else {
      const idx = Math.min(this._visible.length - 1, Math.max(0, Math.floor((x - padL) / step)));
      this.hoverIdx = idx;
      this.hoverY = y;
    }
    this.draw();
  }

  setTheme(themeId) {
    const next = MT5_THEMES[themeId] ? themeId : 'mt5-dark';
    if (this.themeId === next) return;
    this.themeId = next;
    this.draw();
  }

  setSymbolAndTimeframe(symbol, tf, force = false) {
    const nextSym = symbol || 'OANDA:XAUUSD';
    const nextTf = String(tf || '15');
    if (!force && this.symbol === nextSym && this.timeframe === nextTf) return;
    this.symbol = nextSym;
    this.timeframe = nextTf;
    this.hoverIdx = -1;
    this.refresh(true);
  }

  async refresh() {
    if (this.destroyed) return;
    try {
      const url = `/api/market/candles?symbol=${encodeURIComponent(this.symbol)}&tf=${encodeURIComponent(this.timeframe)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (this.destroyed) return;
      if (json.symbol !== this.symbol || String(json.timeframe) !== String(this.timeframe)) return;
      this.data = json;
      this.draw();
      if (this.onData) this.onData(json);
    } catch (err) {
      if (this.onError) this.onError(err);
      this.draw();
    }
  }

  draw() {
    if (this.destroyed || !this.ctx) return;
    const width = Math.max(300, this.container.clientWidth || 1040);
    const height = Math.max(220, this.container.clientHeight || 580);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const t = MT5_THEMES[this.themeId] || MT5_THEMES['mt5-dark'];
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, width, height);

    // Proportional scaling keeps fonts & candle geometry mobile-sharp on 1080x1920 OBS viewports
    const s = Math.max(1, Math.min(1.85, width / 560));
    const tfCode = TF_LABEL[this.timeframe] || this.timeframe;
    const topBarH = Math.round(32 * s);
    const decimals = this.data?.decimals ?? 2;
    const samplePrice = formatPrice(this.data?.bid || 3500, decimals);
    const priceLabelW = Math.max(Math.round(78 * s), Math.round(samplePrice.length * 7.6 * s + 18 * s));
    const padL = Math.round(8 * s);
    const padR = priceLabelW;
    const padT = topBarH + Math.round(4 * s);
    const padB = Math.round(28 * s);
    const plotW = Math.max(120, width - padL - padR);
    const plotH = Math.max(100, height - padT - padB);

    // 0. Authentic MT5 iOS top mini-toolbar (Timeframe + Crosshair / Indicators / Objects)
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(14.5 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const barMidY = topBarH * 0.5;
    ctx.fillText(tfCode, padL + Math.round(8 * s), barMidY);

    ctx.strokeStyle = '#e5e7eb';
    ctx.fillStyle = '#e5e7eb';
    ctx.lineWidth = Math.max(1.3, 1.45 * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const cxIcon = Math.round(width * 0.39);
    const rOut = 8 * s;
    const rGap = 2.6 * s;
    ctx.beginPath();
    ctx.moveTo(cxIcon - rOut, barMidY); ctx.lineTo(cxIcon - rGap, barMidY);
    ctx.moveTo(cxIcon + rGap, barMidY); ctx.lineTo(cxIcon + rOut, barMidY);
    ctx.moveTo(cxIcon, barMidY - rOut); ctx.lineTo(cxIcon, barMidY - rGap);
    ctx.moveTo(cxIcon, barMidY + rGap); ctx.lineTo(cxIcon, barMidY + rOut);
    ctx.stroke();

    const fIconX = Math.round(width * 0.50);
    ctx.font = `italic 600 ${Math.round(17 * s)}px Georgia,"Times New Roman",serif`;
    ctx.textAlign = 'center';
    ctx.fillText('ƒ', fIconX, barMidY + Math.round(1 * s));

    const objX = Math.round(width * 0.61);
    const u = 1 * s;
    ctx.beginPath();
    ctx.moveTo(objX - 4 * u, barMidY - 6 * u);
    ctx.lineTo(objX - 8 * u, barMidY - 6 * u);
    ctx.lineTo(objX - 8 * u, barMidY + 6 * u);
    ctx.lineTo(objX - 4 * u, barMidY + 6 * u);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(objX + 1.5 * u, barMidY - 2.2 * u, 3.6 * u, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(objX - 1.5 * u, barMidY + 7 * u);
    ctx.lineTo(objX + 3.2 * u, barMidY - 0.5 * u);
    ctx.lineTo(objX + 7.8 * u, barMidY + 7 * u);
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topBarH + 0.5);
    ctx.lineTo(width, topBarH + 0.5);
    ctx.stroke();
    ctx.restore();

    const allCandles = this.data?.candles || [];
    if (!allCandles.length) {
      ctx.fillStyle = t.text;
      ctx.font = `600 ${Math.round(14 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('Đang tải biểu đồ nến MT5…', width / 2, height / 2);
      return;
    }

    const sliceCount = Math.min(allCandles.length, Math.max(38, Math.min(this.visibleBars, Math.floor(plotW / (8.2 * s)))));
    const candles = allCandles.slice(allCandles.length - sliceCount);
    this._visible = candles;

    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    if (Number.isFinite(this.data?.ask)) {
      maxP = Math.max(maxP, this.data.ask);
      minP = Math.min(minP, this.data.bid ?? this.data.ask);
    }
    // Give clean top clearance for the 3-line OHLC header + subtle breathing space below
    const span = Math.max(maxP - minP, Math.pow(10, -decimals) * 20);
    minP -= span * 0.14;
    maxP += span * 0.30;
    const yOf = p => padT + ((maxP - p) / (maxP - minP)) * plotH;

    // MT5 mobile right margin spacing (latest candles leave ~18% open space to axis)
    const rightShiftBars = Math.max(7, Math.round(candles.length * 0.22));
    const step = plotW / (candles.length + rightShiftBars);
    const bodyW = Math.max(3, Math.min(Math.round(11 * s), Math.floor(step * 0.64)));
    this._layout = { padL, padT, plotW, plotH, step };

    // 1. MT5 Mobile Dotted Grid & Right Y-Axis Scale
    ctx.save();
    ctx.strokeStyle = t.grid;
    ctx.lineWidth = Math.max(1, 0.9 * s);
    ctx.setLineDash([1.5 * s, 4 * s]);
    ctx.font = `500 ${Math.round(11.5 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.fillStyle = t.axisText;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const rows = 7;
    for (let r = 1; r < rows; r++) {
      const p = minP + ((maxP - minP) * r) / rows;
      const y = Math.round(yOf(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(formatPrice(p, decimals), padL + plotW + Math.round(6 * s), y);
    }

    const cols = Math.max(3, Math.min(4, Math.floor(plotW / (170 * s))));
    const colStart = Math.max(2, Math.floor(candles.length / (cols + 1)));
    const colEvery = Math.max(4, Math.floor((candles.length + rightShiftBars) / (cols + 0.4)));
    ctx.font = `500 ${Math.round(11 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = colStart; i < candles.length; i += colEvery) {
      const x = Math.round(padL + i * step + step * 0.5) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillText(formatMt5Time(candles[i].time, this.timeframe), x, padT + plotH + Math.round(7 * s));
    }
    ctx.restore();

    // Crisp bottom divider above timestamps
    ctx.strokeStyle = t.axisLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH + 0.5);
    ctx.lineTo(padL + plotW + padR, padT + plotH + 0.5);
    ctx.stroke();

    // 2. Crisp MT5 Mobile Candlesticks
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const bull = c.close >= c.open;
      const cx = Math.round(padL + i * step + step * 0.5) + 0.5;
      const yH = Math.round(yOf(c.high));
      const yL = Math.round(yOf(c.low));
      const yO = Math.round(yOf(c.open));
      const yC = Math.round(yOf(c.close));
      const top = Math.min(yO, yC);
      const barH = Math.max(1.5, Math.abs(yC - yO));
      const bx = Math.round(cx - bodyW / 2);

      ctx.strokeStyle = bull ? t.bullBorder : t.bearBorder;
      ctx.lineWidth = Math.max(1.2, 1.15 * s);
      ctx.beginPath();
      ctx.moveTo(cx, yH);
      ctx.lineTo(cx, yL);
      ctx.stroke();

      ctx.fillStyle = bull ? t.bullFill : t.bearFill;
      ctx.fillRect(bx, top, bodyW, barH);
      if (this.themeId === 'mt5-classic' && bull) {
        ctx.strokeRect(bx + 0.5, top + 0.5, Math.max(1, bodyW - 1), Math.max(1, barH - 1));
      }
    }

    // 3. MT5 Dual Bid / Ask Dotted Lines + Highlighted Teal Bid Pill
    const drawDottedLevel = (priceVal, color) => {
      if (!Number.isFinite(priceVal)) return;
      const y = Math.round(yOf(priceVal)) + 0.5;
      if (y < padT || y > padT + plotH) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, 1.05 * s);
      ctx.setLineDash([2 * s, 3 * s]);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.restore();
    };

    drawDottedLevel(this.data.ask, t.askLine);
    drawDottedLevel(this.data.bid, t.bidLine);

    if (Number.isFinite(this.data.bid)) {
      const bidY = Math.round(yOf(this.data.bid));
      if (bidY >= padT && bidY <= padT + plotH) {
        const pillH = Math.round(19 * s);
        const pillX = padL + plotW + Math.round(3 * s);
        const pillW = Math.max(Math.round(66 * s), priceLabelW - Math.round(6 * s));
        const pillY = bidY - pillH / 2;
        ctx.fillStyle = t.bidBadgeBg;
        ctx.beginPath();
        ctx.roundRect?.(pillX, pillY, pillW, pillH, Math.round(3.5 * s));
        if (!ctx.roundRect) ctx.rect(pillX, pillY, pillW, pillH);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${Math.round(11.5 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatPrice(this.data.bid, decimals), pillX + pillW / 2, bidY);
      }
    }

    // 4. MT5 iOS Top-Left 3-Line Info Block (Symbol ▼ TF, O H L C / Description / Status)
    const inspect = this.hoverIdx >= 0 ? candles[this.hoverIdx] : candles.at(-1);
    const infoX = padL + Math.round(6 * s);
    const infoY = padT + Math.round(4 * s);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const symText = `${this.data.code} ▾ `;
    ctx.font = `700 ${Math.round(13.5 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.fillStyle = t.symbolBlue;
    ctx.fillText(symText, infoX, infoY);
    const symW = ctx.measureText(symText).width;

    ctx.font = `500 ${Math.round(12.8 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.fillStyle = t.text;
    const ohlcStr = `${tfCode},  ${formatPrice(inspect.open, decimals)}  ${formatPrice(inspect.high, decimals)}  ${formatPrice(inspect.low, decimals)}  ${formatPrice(inspect.close, decimals)}`;
    ctx.fillText(ohlcStr, infoX + symW, infoY);

    const descText = PAIR_DESCRIPTIONS[this.symbol] || this.data.label || this.data.code;
    ctx.font = `500 ${Math.round(12.8 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.fillStyle = t.text;
    ctx.fillText(descText, infoX, infoY + Math.round(17 * s));

    const statusLine = this.data.stale
      ? 'Market closed'
      : `Live · Spread ${formatPrice(this.data.spread || 0, decimals)} · ${this.data.source || 'MT5'}`;
    ctx.font = `500 ${Math.round(12.2 * s)}px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`;
    ctx.fillStyle = t.muted;
    ctx.fillText(statusLine, infoX, infoY + Math.round(34 * s));
    ctx.restore();

    // 5. Crosshair (interactive room mode)
    if (this.interactive && this.hoverIdx >= 0 && this.hoverY >= padT && this.hoverY <= padT + plotH) {
      const cx = Math.round(padL + this.hoverIdx * step + step * 0.5) + 0.5;
      const cy = Math.round(this.hoverY) + 0.5;
      ctx.save();
      ctx.strokeStyle = t.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.moveTo(padL, cy);
      ctx.lineTo(padL + plotW, cy);
      ctx.stroke();
      ctx.restore();
    }
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.pollTimer);
    this._ro?.disconnect();
    window.removeEventListener('resize', this._onResize);
    if (this._onMove) this.canvas.removeEventListener('mousemove', this._onMove);
    if (this._onLeave) this.canvas.removeEventListener('mouseleave', this._onLeave);
  }
}
