import { ART, createPose } from './temple-art.js?v=hang-rong-v3.3';
import { TempleParticleEngine } from './particles.js?v=hang-rong-v3.1';
import { sampleRitual } from './rituals.js?v=hang-rong-v2.0';
import { createHall } from './hall.js?v=hang-rong-v5.20';
import { createRitualStage } from './ritual-stage.js?v=hang-rong-v2.0';
import { renderRitualBoard } from './ritual-board.js?v=hang-rong-v2.0';
import { createNarration } from './narration.js?v=hang-rong-v2.0';
import { createMusicPlayer, trackCredit } from './music-player.js?v=hang-rong-v1.2';
import { createStageLights } from './stage-lights.js?v=hang-rong-v1.3';
import { createYoutubePlayer } from './youtube-player.js?v=hang-rong-v1.0';
import { createTeaStall } from './tea-stall.js?v=hang-rong-v1.1';
import { createVoiceEngine } from './voice-engine.js?v=voice-queue-v3.7';
import { resolveWsUrl } from './ws-url.js';
import { pickButAppearance, BUT_CONTACT_DISPLAY } from './but-lines.js?v=but-v4';
import { Mt5ChartRenderer } from './mt5-chart.js?v=mt5-v4';

const $ = id => document.getElementById(id);
const preview = location.pathname === '/preview';
// A phone is usually a viewer, not the OBS encoder. Avoid loading a second
// full TradingView canvas on its smaller GPU/CPU.
const liteMode = matchMedia('(max-width: 700px), (prefers-reduced-motion: reduce)').matches;
document.body.classList.toggle('preview', preview);
document.body.classList.toggle('lite-mode', liteMode);

let sprites = ART.anchors.map((_, i) => {
  const frame = createPose(i, 330, 0);
  frame.classList.toggle('active', i === 3);
  $('sprites').append(frame);
  return frame;
});
const sheet = new Image();
sheet.src = ART.sheet;
// Do not let a slow image decode hold the live connection hostage.  The
// Overlay connects immediately; visuals may finish warming up a moment later.
const decodeImage = img => Promise.race([
  img.decode().catch(() => undefined),
  new Promise(resolve => setTimeout(resolve, 3000))
]);
const ready = Promise.all([sheet, document.querySelector('.background')].map(decodeImage));

const noParticles = new Proxy({}, { get: () => () => {} });
const particles = liteMode ? noParticles : new TempleParticleEngine($('particles'));
particles.setIncenseTips([{ x: 540, y: 768 }]);

// The welcome voice follows the newcomer's walk-in (see hall.js). Arrivals
// that land close together share one announcement instead of a voice pile-up.
const pendingWelcomeNames = [];
let welcomeVoiceTimer = null, lastWelcomeVoiceAt = 0;
function flushWelcomeVoice() {
  welcomeVoiceTimer = null;
  const names = pendingWelcomeNames.splice(0);
  if (!names.length || state?.config?.voiceEnabled === false) return;
  lastWelcomeVoiceAt = Date.now();
  const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} và ${names[1]}` : `${names[0]}, ${names[1]} và ${names.length - 2} bạn nữa`;
  voiceEngine.speak(`Chào mừng ${who} đã kéo ghế vào Xóm Trade! Cả xóm chào bạn nhé!`, { priority: 3, category: 'join', voiceMode: 'female', pitch: 1.05, rate: 1.02 });
}
// Khi đang phát bài order: chỉ giữ lời cảm ơn quà và lời giới thiệu bài order,
// tắt các giọng đọc phụ và tiếng hiệu ứng để người xem tập trung nghe nhạc.
let musicFocusActive = false;
const hall = createHall($('hall'), {
  onNewcomerSeated({ name }) {
    pendingWelcomeNames.push(name);
    if (welcomeVoiceTimer) return;
    const wait = Math.max(300, 7000 - (Date.now() - lastWelcomeVoiceAt));
    welcomeVoiceTimer = setTimeout(flushWelcomeVoice, wait);
  }
});
const ritualStage = createRitualStage($('ritualLayer'));
renderRitualBoard($('ritualTiers'));

// These values are read by fit() during module initialization, so they must
// exist before the first layout pass.
let currentOverlaySymbol = '';
let currentOverlayTimeframe = '';
let currentChartMode = 'mt5-dark';
let mt5Chart = null;
let lastServerChartKey = '';
let currentChartRatio = 'auto'; // 'auto' | 'standard' | 'cinema'
// Scale up compact TradingView viewport proportionally so candlesticks,
// wicks and axis numbers remain large and readable on vertical phone LIVE streams.
let isUltraSharp = true;

function fit() {
  $('stage').style.transform = `scale(${Math.min(innerWidth / 1080, innerHeight / 1920)})`;
  if (typeof autoAdjustChartAspect === 'function') autoAdjustChartAspect();
}
addEventListener('resize', fit);
fit();

let ws, self, state, viralState, lastJob, sentComplete, noticeId, lastFrame = 0;
let lastOverlayEventId = '', overlayPollTimer = null, overlayPollBusy = false;
const receivedOverlayEventIds = new Set();
const replayableOverlayEvents = new Set([
  'tug_state_broadcast', 'tug_result_broadcast', 'wheel_result_broadcast',
  'siren_alert_broadcast', 'siren_resolved_broadcast', 'breaking_news_broadcast',
  'street_comedy_broadcast', 'trader_legend_broadcast', 'trader_walk_in',
  'but_visit_broadcast', 'thousand_likes_broadcast', 'new_follower_broadcast',
  'candle_duel_result', 'market_pulse_broadcast', 'heart_milestone_broadcast'
]);

function acceptOverlayEvent(msg) {
  if (!replayableOverlayEvents.has(msg.type) || !msg.eventId) return true;
  if (receivedOverlayEventIds.has(msg.eventId)) return false;
  receivedOverlayEventIds.add(msg.eventId);
  // Bound the de-duplication cache so an all-night stream stays lightweight.
  if (receivedOverlayEventIds.size > 250) receivedOverlayEventIds.delete(receivedOverlayEventIds.values().next().value);
  lastOverlayEventId = msg.eventId;
  return true;
}

async function recoverOverlayEvents() {
  if (overlayPollBusy) return;
  overlayPollBusy = true;
  try {
    const after = lastOverlayEventId ? `?after=${encodeURIComponent(lastOverlayEventId)}` : '';
    const response = await fetch(`/api/overlay/events${after}`, { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json();
    for (const event of payload.events || []) dispatchRealtimeEvent(event);
  } catch {
    // WebSocket will normally deliver instantly; the next short poll retries.
  } finally {
    overlayPollBusy = false;
  }
}

function scheduleOverlayRecovery(delay = 900) {
  clearTimeout(overlayPollTimer);
  overlayPollTimer = setTimeout(async () => {
    await recoverOverlayEvents();
    scheduleOverlayRecovery();
  }, delay);
}

// Used by both the WebSocket fast path and the HTTP recovery path.  The same
// event ID is ignored if both transports happen to deliver it.
function dispatchRealtimeEvent(msg) {
  if (!acceptOverlayEvent(msg)) return false;
  if (msg.type === 'tug_state_broadcast') renderTugState(msg.data);
  else if (msg.type === 'tug_result_broadcast') handleTugResult(msg.data);
  else if (msg.type === 'wheel_result_broadcast') spinWheel(msg.data);
  else if (msg.type === 'siren_alert_broadcast') triggerSiren(msg.data);
  else if (msg.type === 'siren_resolved_broadcast') resolveSiren(msg.data);
  else if (msg.type === 'breaking_news_broadcast') showBreakingNews(msg.data);
  else if (msg.type === 'thousand_likes_broadcast') handleThousandLikesCelebration(msg.data);
  else if (msg.type === 'new_follower_broadcast') handleNewFollowerCelebration(msg.data);
  else if (msg.type === 'street_comedy_broadcast') triggerStreetComedy(msg.data || msg.type);
  else if (msg.type === 'trader_legend_broadcast') triggerLegendProclamation(msg.data?.legend || msg.data);
  else if (msg.type === 'trader_walk_in') triggerTraderWalkIn(msg.data);
  else if (msg.type === 'but_visit_broadcast') triggerButVisit(msg.data);
  else if (msg.type === 'candle_duel_result') handleCandleDuelResult(msg.data);
  else if (msg.type === 'market_pulse_broadcast') handleMarketPulse(msg.data);
  else if (msg.type === 'heart_milestone_broadcast') handleHeartMilestone(msg.data);
  // Receipt is sent only after the local visual handler has started. This lets
  // the remote controller distinguish “request reached server” from “OBS has
  // actually received and begun showing the command”.
  if (!preview && msg.eventId) send('overlay-rendered', { eventId: msg.eventId, eventType: msg.type });
  return true;
}
let ctx, lastPhase = '', milestones = new Set();
let ducked = false, sirenDucked = false, voiceDucked = false, lastActivityId = null;

// Sparse, human crowd requests: these are deliberately low-priority so they
// never drown out alerts, gifts, or the host's major show moments.
const CROWD_VOICE_LINES = [
  { voiceMode: 'female', text: 'Anh ơi, xin một kèo an toàn với ạ!' },
  { voiceMode: 'male', text: 'Trưởng thôn cho em xin kèo, em ngồi chờ nãy giờ rồi!' },
  { voiceMode: 'female', text: 'Có kèo nào đẹp thì gọi em với nha!' },
  { voiceMode: 'male', text: 'Cho xin một lệnh nhẹ tay, đừng quét hai đầu!' },
  { voiceMode: 'female', text: 'Em xin kèo xanh thôi, tài khoản em yếu tim lắm!' },
  { voiceMode: 'male', text: 'Anh em cho xin tín hiệu, em hứa đặt stop-loss!' }
];
let crowdVoiceTimer = null;

function triggerCrowdVoiceRequest() {
  if (!isPrimary() || document.hidden || ctx?.state !== 'running') return scheduleCrowdVoiceRequest();
  const line = CROWD_VOICE_LINES[Math.floor(Math.random() * CROWD_VOICE_LINES.length)];
  const seats = [...document.querySelectorAll('#hall .hall-person')];
  const seat = seats[Math.floor(Math.random() * seats.length)];
  if (seat) {
    const speech = seat.querySelector('.trader-speech');
    const gesture = seat.querySelector('.trader-gesture');
    if (speech) speech.textContent = line.text.replace(/^.*?:\s*/, '').replace(' ạ!', '!');
    if (gesture) gesture.textContent = line.voiceMode === 'female' ? '🙋‍♀️' : '🙋‍♂️';
    seat.classList.add('talking', 'gesturing');
    setTimeout(() => { if (speech) speech.textContent = ''; seat.classList.remove('talking', 'gesturing'); }, 6200);
  }
  voiceEngine.speak(line.text, { priority: 5, category: 'crowd-request', voiceMode: line.voiceMode, pitch: line.voiceMode === 'female' ? 1.12 : .94, rate: 1.04 });
  scheduleCrowdVoiceRequest();
}

function scheduleCrowdVoiceRequest() {
  clearTimeout(crowdVoiceTimer);
  crowdVoiceTimer = setTimeout(triggerCrowdVoiceRequest, 28000 + Math.floor(Math.random() * 18000));
}
scheduleCrowdVoiceRequest();

const isPrimary = () => !preview && self && state?.renderer === self;
let wasPrimary = false;
let embeddedMuted = false;

const recentSocialCelebrations = new Map();
function shouldSpeakCelebration(key, cooldownMs = 4500) {
  if (!key) return true;
  const now = Date.now();
  const prev = recentSocialCelebrations.get(key) || 0;
  if (now - prev < cooldownMs) return false;
  recentSocialCelebrations.set(key, now);
  if (recentSocialCelebrations.size > 80) {
    const oldest = recentSocialCelebrations.keys().next().value;
    if (oldest !== undefined) recentSocialCelebrations.delete(oldest);
  }
  return true;
}

const narration = createNarration({
  isPrimary,
  getConfig: () => state?.config,
  onError: id => send('audio-error', { id }),
  onDucking: value => { ducked = value; updateMusic(); }
});

const rawVoiceEngine = createVoiceEngine({
  onDucking: value => { voiceDucked = value; updateMusic(); },
  enabled: true
});
// Only the unlocked primary broadcast overlay owns live speech; secondary tabs
// and muted embedded previews must never start speech (nor kill sibling speech).
const voiceEngine = new Proxy(rawVoiceEngine, {
  get(target, key) {
    const value = target[key];
    if (typeof value !== 'function') return value;
    if (String(key).startsWith('speak')) {
      return (...args) => {
        if (!(ctx?.state === 'running' && isPrimary() && !embeddedMuted)) return false;
        if (musicFocusActive && key !== 'speakGift' && !(key === 'speak' && args[1]?.category === 'music-order')) return false;
        return value.apply(target, args);
      };
    }
    return value.bind(target);
  }
});

function send(type, data = {}) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...data }));
}

async function enableAudio() {
  if (preview) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const isRunning = ctx.state === 'running';
    if ($('enableAudio')) $('enableAudio').hidden = !isRunning;
    if (isPrimary()) {
      send('audio', { enabled: isRunning });
    }
    voiceEngine.unlock();
    updateMusic();
    if (isRunning) tone('bell');
  } catch {
    if ($('enableAudio')) $('enableAudio').hidden = false;
  }
}
if ($('enableAudio')) $('enableAudio').onclick = enableAudio;

// Global interaction unlock & parent message unlock
['click', 'touchstart', 'pointerdown', 'keydown'].forEach(evt => {
  window.addEventListener(evt, () => {
    if (!ctx || ctx.state !== 'running') enableAudio();
    voiceEngine.unlock();
  }, { passive: true });
});

window.addEventListener('message', e => {
  if (e.data === 'enable-audio' || e.data?.type === 'enable-audio') {
    enableAudio();
    voiceEngine.unlock();
  }
  if (e.data?.type === 'voice-speak') {
    const d = e.data;
    if (d.category === 'welcome') voiceEngine.speakWelcome(d.name, true);
    else if (d.category === 'follow') voiceEngine.speakFollow(d.name, true);
    else if (d.category === 'gift') voiceEngine.speakGift(d.name, d.giftName, d.count, d.coins || 0);
    else if (d.category === 'dog') voiceEngine.speakDog(d.quote);
    else voiceEngine.speak(d.text);
  }
  if (e.data?.type === 'set-stealth-watermark') {
    const shield = $('stealthShield');
    const grid = $('stealthWatermarkGrid');
    if (shield) {
      if (e.data.reveal) {
        shield.classList.add('revealed');
      } else {
        shield.classList.remove('revealed');
      }
    }
    if (grid && e.data.opacity != null && !e.data.reveal) {
      grid.style.opacity = e.data.opacity;
    }
  }
  if (e.data?.type === 'set-chart-ratio') {
    setChartRatio(e.data.ratio || 'auto');
  }
  if (e.data?.type === 'set-chart-sharpness') {
    setChartSharpness(!!e.data.sharp);
  }
  if (e.data?.type === 'set-chart-timeframe') {
    updateOverlayTradingView(currentOverlaySymbol || 'OANDA:XAUUSD', e.data.tf || '15', true);
  }
  if (e.data?.type === 'trigger-street-comedy') {
    triggerStreetComedy(e.data);
  }
  if (e.data?.type === 'trigger-legend-proclamation') {
    triggerLegendProclamation(e.data.legend);
  }
  if (e.data?.type === 'trigger-trader-walk-in') {
    triggerTraderWalkIn(e.data);
  }
  if (e.data?.type === 'trigger-but-visit') {
    triggerButVisit(e.data);
  }
  if (e.data?.type === 'trigger-follower-celebration') {
    handleNewFollowerCelebration(e.data);
  }
  if (e.data?.type === 'trigger-thousand-likes') {
    handleThousandLikesCelebration(e.data);
  }
  if (e.data?.type === 'set-voice-name') {
    if (voiceEngine && typeof voiceEngine.setVoiceByName === 'function') {
      voiceEngine.setVoiceByName(e.data.name);
    }
  }
  if (e.data?.type === 'set-embedded-preview') {
    embeddedMuted = !!e.data.muted;
    if (voiceEngine) {
      voiceEngine.setEnabled(!embeddedMuted && (state?.config?.voiceEnabled ?? true));
    }
    if (embeddedMuted) {
      narration.stop();
      musicPlayer.pause();
      if (director.playing) { stopDirectorPlayback(); musicFocusActive = false; }
    } else {
      updateMusic();
    }
  }
});

// Check URL param for watermark reveal
if (new URLSearchParams(location.search).get('revealWatermark') === '1') {
  $('stealthShield')?.classList.add('revealed');
}

// ============================================================================
// Zero-Dependency Web Audio Synthesis Engine (Temple Bells + Cyberpunk FX)
// ============================================================================
function tone(kind = 'bell') {
  if (!ctx || ctx.state !== 'running' || !isPrimary() || embeddedMuted || musicFocusActive) return;
  const volume = state?.config?.volume ?? 0.8;
  if (volume <= 0) return;
  const t = ctx.currentTime;

  if (kind === 'wood-click') {
    // Short burst noise + bandpass filter (350Hz, Q=12, decay 0.03s)
    try {
      const bufferSize = Math.floor(ctx.sampleRate * 0.035);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.007));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 350;
      filter.Q.value = 12;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume * 0.4, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(t);
      noise.stop(t + 0.035);
    } catch {}
    return;
  }

  if (kind === 'siren') {
    // Frequency Ramp Sawtooth: 400Hz -> 950Hz -> 400Hz
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(400, t);
      osc.frequency.linearRampToValueAtTime(950, t + 0.38);
      osc.frequency.linearRampToValueAtTime(400, t + 0.75);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(volume * 0.28, t + 0.05);
      gain.gain.setValueAtTime(volume * 0.28, t + 0.7);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.85);
    } catch {}
    return;
  }

  if (kind === 'bull-win') {
    // Triumphant ascending arpeggio (E4, G4, B4, E5) + bell/chime harmonics
    const notes = [329.63, 392.00, 493.88, 659.25, 1318.5];
    notes.forEach((freq, idx) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx === notes.length - 1 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, t + idx * 0.09);
        gain.gain.setValueAtTime(0.0001, t + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(volume * 0.25 / (idx + 1), t + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.09 + (idx === notes.length - 1 ? 1.6 : 0.6));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t + idx * 0.09);
        osc.stop(t + idx * 0.09 + (idx === notes.length - 1 ? 1.7 : 0.7));
      } catch {}
    });
    return;
  }

  if (kind === 'bear-win') {
    // Dramatic descending heavy gong / bass impact: 220Hz -> 140Hz -> 90Hz
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 1.2);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(450, t);
      filter.frequency.exponentialRampToValueAtTime(120, t + 1.2);

      gain.gain.setValueAtTime(volume * 0.4, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 2.0);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 2.1);
    } catch {}
    return;
  }

  if (kind === 'breaking-news' || kind === 'fanfare') {
    // TV news fanfare triad (G4, C5, E5, G5)
    const freqs = [392.00, 523.25, 659.25, 783.99];
    freqs.forEach((freq, idx) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t + idx * 0.08);
        gain.gain.setValueAtTime(0.0001, t + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(volume * 0.22, t + idx * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.08 + 0.7);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t + idx * 0.08);
        osc.stop(t + idx * 0.08 + 0.75);
      } catch {}
    });
    return;
  }

  if (kind === 'broken-glass') {
    try {
      const bufferSize = Math.floor(ctx.sampleRate * 0.28);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.04));
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 2200;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume * 0.3, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(t);
      noise.stop(t + 0.28);
    } catch {}
    return;
  }

  if (kind === 'chime') {
    for (const [i, f] of [880, 1320, 1760].entries()) {
      try {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(volume * 0.15 / (i + 1), t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.9);
      } catch {}
    }
    return;
  }

  if (kind === 'gong') {
    const gongFreqs = [140, 280, 420, 560];
    for (const [i, f] of gongFreqs.entries()) {
      try {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = i === 0 ? 'sine' : 'triangle';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(volume * 0.22 / (i + 1), t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 4.2);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 4.5);
      } catch {}
    }
    return;
  }

  if (kind === 'chicken') {
    try {
      for (let c = 0; c < 3; c++) {
        const delay = c * 0.16;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(680 - c * 50, t + delay);
        o.frequency.exponentialRampToValueAtTime(320, t + delay + 0.13);
        g.gain.setValueAtTime(0.0001, t + delay);
        g.gain.exponentialRampToValueAtTime(volume * 0.16, t + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.14);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t + delay);
        o.stop(t + delay + 0.15);
      }
    } catch {}
    return;
  }

  if (kind === 'dog_bark') {
    try {
      for (let b = 0; b < 2; b++) {
        const delay = b * 0.20;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(260, t + delay);
        o.frequency.exponentialRampToValueAtTime(140, t + delay + 0.14);
        g.gain.setValueAtTime(0.0001, t + delay);
        g.gain.exponentialRampToValueAtTime(volume * 0.18, t + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.15);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t + delay);
        o.stop(t + delay + 0.16);
      }
    } catch {}
    return;
  }

  if (kind === 'slapstick_run') {
    try {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(280, t);
      o.frequency.linearRampToValueAtTime(850, t + 0.4);
      o.frequency.linearRampToValueAtTime(220, t + 0.8);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume * 0.18, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.9);
    } catch {}
    return;
  }

  // Default: Bell (Temple Great Bell)
  const bellFreqs = kind !== 'like' ? [220, 445, 665, 1120] : [450, 760];
  for (const [i, f] of bellFreqs.entries()) {
    try {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume * (kind !== 'like' ? .11 : .2) / (i + 1), t + .01);
      g.gain.exponentialRampToValueAtTime(.0001, t + (kind !== 'like' ? 3.5 : .18));
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + (kind !== 'like' ? 4 : .2));
    } catch {}
  }
}

// Nhạc nền: 1 bài lặp lại, hoặc cả danh sách theo thể loại (xáo bài, chuyển
// bài mượt).  Khi giọng đọc / lời xăm / còi báo động chạy thì nhạc tự giảm.
const musicPlayer = createMusicPlayer({
  fetchCatalog: async () => {
    const response = await fetch('/api/music', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).tracks || [];
  },
  onError: () => {
    if (state?.config?.musicMode === 'playlist') return; // danh sách tự bỏ qua bài lỗi
    if ($('connection')) {
      $('connection').hidden = false;
      $('connection').textContent = 'Không phát được nhạc nền. Kiểm tra file và chọn lại bài trong admin.';
    }
  },
  // Nhạc ghi công (CC BY) phải hiện tên bài và tác giả khi phát.
  onTrackStart: track => {
    if (track.artist && track.license !== 'Nhạc tự tạo') addTickerItem(trackCredit(track));
    stageLights.setTrack(track);
  }
});
const stageLights = createStageLights($('hall').parentElement);
const ytPlayer = createYoutubePlayer($('stage'));
const teaStall = createTeaStall($('stage'), $('hall'), { findSeat: (id, name) => hall.findSeat?.(id, name) });
// Cả xóm nhún nhảy khi đang có bài show/order phát (hall.js đọc class này).
setInterval(() => document.body.classList.toggle('music-live', musicFocusActive), 1000);

// ---------------------------------------------------------------------------
// Order nhạc bằng quà: server giữ hàng chờ, màn hình phát chính phát bài.
// ---------------------------------------------------------------------------
let lastOrderAnnounceId = '';
// Điều phối nhạc: bài order > show ca nhạc (YouTube) > nhạc nền.
// Show chạy theo khối: mỗi khối vài bài cùng thể loại, hết khối thì nghỉ
// bằng nhạc nền sao cho tổng thời gian ~70% show, ~30% nhạc nền.
const director = {
  playing: null,        // { kind: 'order'|'show', id, startedAt }
  phase: 'bg',          // 'show' | 'bg'
  bgUntil: 0,
  blockLeft: 0,
  blockSec: 0,
  genreOrder: [],
  genreIndex: -1,
  songQueues: new Map(),
  songsKey: ''
};

function showSongsByGenre(songs) {
  const key = songs.map(x => x.videoId + x.genre).join('|');
  if (key !== director.songsKey) {
    director.songsKey = key;
    director.songQueues.clear();
    director.genreOrder = [...new Set(songs.map(x => x.genre || 'khac'))].sort(() => Math.random() - .5);
    director.genreIndex = -1;
  }
}

function nextShowSong(songs) {
  showSongsByGenre(songs);
  if (!director.genreOrder.length) return null;
  if (director.blockLeft <= 0 || director.genreIndex < 0) {
    director.genreIndex = (director.genreIndex + 1) % director.genreOrder.length;
    director.blockLeft = Math.max(1, state?.config?.show?.blockSize || 3);
    director.blockSec = 0;
  }
  const genre = director.genreOrder[director.genreIndex];
  let queue = director.songQueues.get(genre);
  if (!queue?.length) {
    queue = songs.filter(x => (x.genre || 'khac') === genre).sort(() => Math.random() - .5);
    director.songQueues.set(genre, queue);
  }
  director.blockLeft--;
  return queue.shift() || null;
}

function stopDirectorPlayback() {
  if (director.playing?.source === 'youtube') ytPlayer.stop();
  if (director.playing?.source === 'file') musicPlayer.endFocus(false);
  director.playing = null;
}

function finishShowSong(status) {
  const p = director.playing;
  director.playing = null;
  if (!p) return;
  const sec = Math.max(0, (Date.now() - p.startedAt) / 1000);
  if (status !== 'error') director.blockSec += sec;
  const ratio = state?.config?.show?.ratio ?? .7;
  if (director.blockLeft <= 0 && director.blockSec > 0) {
    // Hết khối thể loại: nghỉ bằng nhạc nền, dài theo tỉ lệ 70/30.
    director.phase = 'bg';
    director.bgUntil = Date.now() + Math.max(45, director.blockSec * (1 - ratio) / ratio) * 1000;
  }
  syncMusicDirector(state?.musicOrders);
}

function startPlayback(kind, item, onEnded) {
  musicFocusActive = true;
  musicPlayer.hold();
  const label = kind === 'order' ? `🎤 Order của @${item.nickname}` : `🎙️ ${item.title}`;
  const volume = kind === 'order' ? (state?.musicOrders?.volume ?? .8) : (state?.config?.show?.volume ?? .8);
  if (item.source === 'youtube' || item.videoId) {
    director.playing = { kind, id: item.id || item.videoId, source: 'youtube', startedAt: Date.now() };
    ytPlayer.play(item, { volume, label, onEnded });
  } else {
    director.playing = { kind, id: item.id, source: 'file', startedAt: Date.now() };
    musicPlayer.playFocus(item, { volume, onEnded });
  }
  stageLights.setTrack(kind === 'order' ? { ...item, isOrder: true } : { ...item, isShow: true });
}

function syncMusicDirector(orders) {
  stageLights.showOrders(orders);
  const order = orders?.current || null;
  const primary = isPrimary() && !embeddedMuted && !preview;
  if (!primary) {
    if (director.playing) { stopDirectorPlayback(); musicFocusActive = false; }
    return;
  }

  if (order) {
    if (director.playing?.kind === 'order' && director.playing.id === order.id) return;
    if (director.playing) stopDirectorPlayback();
    voiceEngine.stop?.();
    startPlayback('order', order, status => {
      director.playing = null;
      send('music-order-ended', { id: order.id, status });
    });
    if (lastOrderAnnounceId !== order.id) {
      lastOrderAnnounceId = order.id;
      addTickerItem(`🎤 Bài order của @${order.nickname}: #${order.code} ${order.title}${order.artist ? ' – ' + order.artist : ''}`);
      voiceEngine.speak(`Bài order của ${order.nickname}: ${order.title}. Cả xóm cùng nghe nhé!`, { priority: 1, category: 'music-order', voiceMode: 'female' });
    }
    return;
  }
  if (director.playing?.kind === 'order') stopDirectorPlayback();

  const show = state?.config?.show;
  const songs = state?.config?.showSongs || [];
  if (show?.enabled && songs.length) {
    if (director.playing?.kind === 'show') return;
    if (director.phase === 'bg' && Date.now() < director.bgUntil) {
      releaseToBackground();
      return;
    }
    director.phase = 'show';
    const song = nextShowSong(songs);
    if (!song) { releaseToBackground(); return; }
    startPlayback('show', song, finishShowSong);
    addTickerItem(`🎙️ Show ca nhạc: ${song.title}${song.artist ? ' – ' + song.artist : ''}`);
    return;
  }
  if (director.playing) stopDirectorPlayback();
  releaseToBackground();
}

function releaseToBackground() {
  if (!musicFocusActive && !musicPlayer.held) return;
  musicFocusActive = false;
  musicPlayer.release();
  if (!state?.musicOrders?.current) stageLights.showOrders(null);
  updateMusic();
}
// Hết giờ nghỉ nhạc nền thì quay lại show, kể cả khi không có tin mới từ server.
setInterval(() => { if (director.phase === 'bg' && director.bgUntil && Date.now() >= director.bgUntil && !director.playing) { director.bgUntil = 0; syncMusicDirector(state?.musicOrders); } }, 2000);

let musicToastTimer = null;
function showMusicOrderNotice(notice) {
  if (!notice) return;
  const track = notice.track ? `#${notice.track.code} ${notice.track.title}` : '';
  const text = notice.kind === 'queued'
    ? `🎶 @${notice.nickname} đã order ${track} · vị trí ${notice.position}`
    : notice.kind === 'need-gift'
      ? `🎶 @${notice.nickname} chọn ${track} · tặng quà từ ${notice.minCoins} xu để phát`
      : notice.kind === 'not-found'
        ? `🎶 Chưa có bài ${notice.request} · gõ "order + số" (1–${notice.menuSize})`
        : notice.kind === 'queue-full'
          ? '🎶 Hàng chờ order nhạc đã đầy, thử lại sau nhé'
          : notice.kind === 'user-limit'
            ? `🎶 @${notice.nickname} đã có bài trong hàng chờ rồi`
            : '';
  if (!text) return;
  let toast = $('musicOrderToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'musicOrderToast';
    toast.className = 'music-order-toast';
    document.body.append(toast);
  }
  toast.textContent = text;
  toast.classList.add('show');
  clearTimeout(musicToastTimer);
  musicToastTimer = setTimeout(() => toast.classList.remove('show'), 5200);
  if (notice.kind === 'queued') addTickerItem(text);
}

// Quảng cáo thực đơn nhạc trên dải chữ chạy khi bật order.
let musicMenuCache = [];
async function advertiseMusicMenu() {
  if (!state?.musicOrders?.enabled) return;
  try {
    if (!musicMenuCache.length) {
      const r = await fetch('/api/music/orders', { cache: 'no-store' });
      if (r.ok) musicMenuCache = (await r.json()).menu || [];
      setTimeout(() => { musicMenuCache = []; }, 10 * 60_000);
    }
  } catch {}
  if (!musicMenuCache.length) return;
  const sample = [...musicMenuCache].sort(() => Math.random() - .5).slice(0, 5).map(t => `#${t.code} ${t.title}`).join(' · ');
  addTickerItem(`🎶 ORDER NHẠC: gõ "order + số bài" rồi tặng quà từ ${state.musicOrders.minCoins} xu · ${sample}`);
}
setInterval(advertiseMusicMenu, 75_000);
musicPlayer.setBlockedHandler(isBlocked => { if ($('enableAudio')) $('enableAudio').hidden = !isBlocked; });

function updateMusic() {
  // Background audio is an HTMLAudioElement and can be allowed to autoplay by
  // OBS even before Web Audio is unlocked.  Do not unnecessarily wait for an
  // AudioContext: try immediately, then reveal the explicit unlock button
  // only if Chromium rejects autoplay.
  const config = state?.config || {};
  const mode = config.musicMode === 'playlist' ? 'playlist' : 'single';
  const enabled = !embeddedMuted && !preview && (mode === 'playlist' || Boolean(config.musicFile));
  // Audio ducking priority: Siren drops to 15%, regular ducking (fortune/TTS) drops to 30%
  const isDucking = sirenDucked || ducked || voiceDucked;
  const duck = sirenDucked ? 0.15 : (isDucking ? 0.316 : 1);
  ytPlayer.duck(isDucking ? .55 : 1);
  musicPlayer.update({
    enabled,
    mode,
    file: config.musicFile || '',
    genres: config.musicGenres || [],
    volume: config.musicVolume != null ? config.musicVolume : 0.35,
    duck
  });
}

const safeImage = value => {
  try {
    const u = new URL(value);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
};

function setJob(job) {
  narration.setJob(job);
  document.body.classList.remove('reading-fortune', 'thanking-donor');
  $('donationThanks').hidden = true;
  $('walker').hidden = !job;
  for (const key of ['fortune', 'lantern', 'ceremony']) $(key).hidden = true;
  ritualStage(null);
  hall.animate(null);
  milestones = new Set();
  lastPhase = '';
  if (!job) return;

  if (job.thanks) {
    const thanks = job.thanks;
    $('thanksName').textContent = thanks.nickname;
    $('thanksCoins').textContent = `${Number(thanks.coins).toLocaleString('vi-VN')} xu`;
    $('thanksGift').textContent = `${thanks.giftName} ×${thanks.quantity}${job.simulated ? ' · Tương tác thử' : ''}`;
    const initial = $('thanksInitial'), avatar = $('thanksAvatar');
    initial.textContent = Array.from(thanks.nickname)[0] || '♡';
    initial.hidden = false;
    const image = safeImage(thanks.avatar);
    avatar.hidden = !image;
    avatar.onerror = () => { avatar.hidden = true; initial.hidden = false; };
    if (image) { avatar.src = image; initial.hidden = true; } else avatar.removeAttribute('src');
  }

  $('name').textContent = job.nickname;
  $('action').textContent = `${state.actions[job.action]}${job.kind === 'gift' ? ` · ${job.giftName} ×${job.quantity}` : ''}${job.simulated ? ' · Thử' : ''}`;
  $('wish').textContent = '';
  $('initial').textContent = job.nickname.slice(0, 1).toUpperCase();
  $('initial').hidden = false;
  const src = safeImage(job.avatar);
  $('avatar').hidden = !src;
  if (src) { $('avatar').src = src; $('initial').hidden = true; }
  $('avatar').onerror = () => { $('avatar').hidden = true; $('initial').hidden = false; };
  $('lanternText').textContent = job.comment || 'Bình an';

  if (job.fortune) {
    $('fortuneNumber').textContent = `LỜI XĂM SỐ ${job.fortune.number}`;
    $('fortuneTitle').textContent = job.fortune.title;
    $('fortunePoem').textContent = job.fortune.text;
    $('fortuneText').textContent = job.fortune.message;
    $('fortuneRecipient').textContent = `Gửi ${job.nickname}`;
  }
  $('ceremonyName').textContent = job.nickname;
}

function render(s) {
  const previousRenderer = state?.renderer;
  state = s;
  $('title').textContent = s.config.sceneTitle;
  $('channel').textContent = s.source.status === 'connected' ? '@' + s.source.username : 'Hữu duyên gặp gỡ';
  $('top').replaceChildren();
  const leaders = s.hall?.leaderboard || [];
  $('rankingTitle').textContent = s.hall?.mode === 'demo' ? 'TOP MÔ PHỎNG' : 'Tấm lòng thành';
  $('ritualBoard').hidden = !s.config.showRitualBoard;
  $('ranking').hidden = !s.config.showLeaderboard;
  const tugArenaEl = $('tugArena');
  if (tugArenaEl) {
    const nextTugHidden = s.config.showTugArena === false;
    if (tugArenaEl.hidden !== nextTugHidden) {
      tugArenaEl.hidden = nextTugHidden;
      autoAdjustChartAspect();
    }
  }
  const fomoStripEl = $('fomoHookStrip');
  if (fomoStripEl) {
    const nextFomoHidden = s.config?.autoFeatures?.fomoBar === false;
    const duelChip = $('fomoDuelChip');
    if (duelChip) duelChip.hidden = s.config?.autoFeatures?.candleDuel === false;
    if (fomoStripEl.hidden !== nextFomoHidden) {
      fomoStripEl.hidden = nextFomoHidden;
      autoAdjustChartAspect();
    }
  }
  $('sessionTotal').textContent = s.hall?.mode === 'demo' ? 'Xóm Trade mô phỏng' : `${s.hall?.totalCoins.toLocaleString('vi-VN') || 0} xu trong phiên`;
  hall.render(s.hall);
  const totalReal = s.hall?.totalParticipants || 0;
  $('hallRoster').textContent = s.hall?.mode === 'demo'
    ? `Xóm Trade mô phỏng · ${totalReal} người`
    : totalReal > 0
      ? `Xóm Trade LIVE · ${totalReal} khách${s.hall?.rotationPages > 1 ? ` · Nhóm ${s.hall.rotationPage}/${s.hall.rotationPages}` : ''}`
      : 'Xóm Trade · Đang đón khách TikTok LIVE';

  const activity = s.interactions?.current;
  $('interactionName').textContent = activity?.nickname || '';
  $('interactionText').textContent = activity?.text || '';
  $('interactionCount').textContent = activity?.count > 1 ? `${activity.count} tương tác được ghi nhận` : '';

  // Trigger Intelligent Voice Narration for Live Interactions
  if (activity && activity.id !== lastActivityId) {
    lastActivityId = activity.id;
    if (activity.kind === 'follow') {
      handleNewFollowerCelebration({ nickname: activity.nickname });
    } else if (activity.kind === 'like' && Number(activity.count) >= 1000) {
      handleThousandLikesCelebration({ nickname: activity.nickname, likeCount: activity.count });
    } else if (s.config?.voiceEnabled !== false) {
      // Joins are welcomed by name once the newcomer has walked to their seat.
      if (activity.kind === 'gift') {
        voiceEngine.speakGift(activity.nickname, activity.giftName || 'Hoa Hồng', activity.quantity || activity.count || 1, activity.coins || s.notice?.coins || 0);
      }
    }
  }

  if (!leaders.length) {
    const p = document.createElement('p');
    p.textContent = 'Chưa có người tặng quà';
    $('top').append(p);
  }
  leaders.slice(0, 4).forEach((u, i) => {
    const row = document.createElement('div');
    row.className = 'rank-row';
    const name = document.createElement('span'), points = document.createElement('b');
    name.textContent = `${i + 1}. ${u.name}`;
    points.textContent = `${u.coins.toLocaleString('vi-VN')} xu`;
    row.append(name, points);
    $('top').append(row);
  });

  $('nextName').textContent = s.queue[0]?.nickname || 'Chờ người hữu duyên';
  $('waiting').textContent = `${s.queue.length} lượt chờ${s.paused ? ' · Tạm dừng' : ''}`;

  if (s.current?.id !== lastJob) {
    lastJob = s.current?.id;
    sentComplete = null;
    setJob(s.current);
  }

  if (s.notice && s.notice.id !== noticeId) {
    noticeId = s.notice.id;
    $('giftNotice').replaceChildren();
    const title = document.createElement('strong'), detail = document.createElement('small');
    title.textContent = `${s.notice.nickname} · ${s.notice.giftName} ×${s.notice.quantity}${s.notice.coins > 0 ? ` (+${s.notice.coins} xu)` : ''}`;
    detail.textContent = s.notice.simulated ? 'Tương tác thử' : 'Cảm ơn tấm lòng của bạn';
    $('giftNotice').append(title, detail);
    if (s.config?.voiceEnabled !== false && (!activity || activity.kind !== 'gift')) {
      voiceEngine.speakGift(s.notice.nickname, s.notice.giftName, s.notice.quantity, s.notice.coins || 0);
    }
  }

  if (s.config?.voiceEnabled !== undefined) voiceEngine.setEnabled(!embeddedMuted && s.config.voiceEnabled);
  if (s.config?.voiceVolume !== undefined) voiceEngine.setVolume(s.config.voiceVolume);

  if ($('enableAudio') && (!ctx || ctx.state !== 'running')) $('enableAudio').hidden = false;
  const currentlyPrimary = isPrimary();
  if (previousRenderer !== s.renderer && currentlyPrimary) enableAudio();
  if (!currentlyPrimary) {
    narration.stop();
    const vst = voiceEngine.getState?.();
    if (wasPrimary || vst?.isSpeaking || (vst?.queueLength || 0) > 0) {
      voiceEngine.stop();
    }
  }
  wasPrimary = currentlyPrimary;
  syncMusicDirector(s.musicOrders);
  updateMusic();
  const serverChartSymbol = s.config.chartSymbol || 'OANDA:XAUUSD';
  const serverChartTf = s.config.chartTimeframe || '15';
  const serverChartMode = s.config.chartMode || 'mt5-dark';
  const serverChartKey = `${serverChartSymbol}:${serverChartTf}:${serverChartMode}`;
  if (serverChartKey !== lastServerChartKey) {
    lastServerChartKey = serverChartKey;
    updateOverlayTradingView(serverChartSymbol, serverChartTf, false, serverChartMode);
  }
}

function autoAdjustChartAspect() {
  const board = $('forexChartBoard');
  const tvFrame = $('tv_chart_container');
  const chip = $('chartAspectChip');
  if (!board || !tvFrame) return;

  board.classList.toggle('sharp-ultra', isUltraSharp);
  board.classList.toggle('ratio-cinema', currentChartRatio === 'cinema');
  board.classList.toggle('ratio-standard', currentChartRatio === 'standard');
  board.dataset.chartMode = currentChartMode;

  const fomoStrip = $('fomoHookStrip');
  const fomoVisible = fomoStrip ? !fomoStrip.hidden : (state?.config?.autoFeatures?.fomoBar !== false);
  const fomoH = fomoVisible ? 44 : 0;
  // Bố cục 07/12: chart to hơn, sân khấu khách dồn lên, chừa đáy màn hình
  // cho bình luận TikTok đè lên.
  const boardHeight = currentChartRatio === 'cinema'
    ? 880
    : currentChartRatio === 'standard'
      ? 720
      : (fomoVisible ? 818 : 850);
  board.style.height = `${boardHeight}px`;

  const isTvMode = currentChartMode === 'tradingview';
  const compactViewport = innerWidth < 700 || (innerHeight / Math.max(innerWidth, 1)) > 1.35;
  const chartZoom = !isTvMode
    ? 1
    : compactViewport
      ? (isUltraSharp ? 2.25 : 1.75)
      : (isUltraSharp ? 2.0 : 1.55);
  board.style.setProperty('--chart-zoom', String(chartZoom));

  const boardTop = 74;
  if (fomoStrip) fomoStrip.style.top = `${boardTop + boardHeight + 8}px`;
  const tugTop = boardTop + boardHeight + 10 + fomoH;
  const tugHeight = 148;
  const tugArena = $('tugArena');
  const tugVisible = tugArena ? !tugArena.hidden : (state?.config?.showTugArena !== false);
  const panelTop = tugVisible ? (tugTop + tugHeight + 10) : (boardTop + boardHeight + 12 + fomoH);
  const ritualBoard = document.querySelector('.ritual-board');
  const rankingBoard = $('ranking') || document.querySelector('.ranking');
  if (tugArena) tugArena.style.top = `${tugTop}px`;
  if (ritualBoard) ritualBoard.style.top = `${panelTop}px`;
  if (rankingBoard) rankingBoard.style.top = `${panelTop}px`;
  const theaterStage = $('comedyTheaterStage');
  if (theaterStage) {
    theaterStage.style.top = `${boardTop}px`;
    theaterStage.style.height = `${boardHeight}px`;
  }

  if (chip) {
    chip.textContent = currentChartMode === 'obs-transparent'
      ? '🪟 OBS TRONG SUỐT'
      : currentChartMode === 'tradingview'
        ? `🔍 ${chartZoom.toFixed(2)}× · TRADINGVIEW`
        : currentChartMode === 'mt5-classic'
          ? '📊 MT5 CỔ ĐIỂN · BID/ASK'
          : '📊 MT5 LIVE · BID/ASK';
  }
  tvFrame.style.height = 'auto';
}

function setChartRatio(ratio = 'auto') {
  currentChartRatio = ratio;
  autoAdjustChartAspect();
  mt5Chart?.draw?.();
}

function setChartSharpness(sharp = true) {
  isUltraSharp = sharp;
  autoAdjustChartAspect();
  mt5Chart?.draw?.();
}

window.setChartRatio = setChartRatio;
window.setChartSharpness = setChartSharpness;

const TV_EMBED_SYMBOLS = { 'OANDA:XAUUSD': 'FOREXCOM:XAUUSD' };

function updateOverlayTradingView(symbol = 'OANDA:XAUUSD', tf = '15', force = false, chartMode = currentChartMode) {
  const container = $('tv_chart_container');
  if (!container) return;

  const symbolNames = {
    'FX:EURUSD': 'EUR/USD',
    'FX:GBPUSD': 'GBP/USD',
    'FX:USDJPY': 'USD/JPY',
    'OANDA:XAUUSD': 'VÀNG (XAU/USD)'
  };
  const tfText = String(tf) === '1D'
    ? '1D'
    : String(tf) === '240'
      ? '4H'
      : String(tf) === '60'
        ? '1H'
        : `${tf}M`;
  if ($('forexBoardTitle')) {
    $('forexBoardTitle').textContent = `${symbolNames[symbol] || symbol} · ${tfText}`;
  }

  const normalizedMode = chartMode || 'mt5-dark';
  const modeChanged = currentChartMode !== normalizedMode;
  currentChartMode = normalizedMode;
  autoAdjustChartAspect();

  const brandMask = $('tvBrandMask');
  if (brandMask) brandMask.hidden = normalizedMode !== 'tradingview';

  if (
    !force &&
    !modeChanged &&
    currentOverlaySymbol === symbol &&
    currentOverlayTimeframe === tf &&
    (normalizedMode === 'obs-transparent' || (normalizedMode === 'tradingview' ? container.querySelector('iframe') : mt5Chart))
  ) {
    return;
  }
  currentOverlaySymbol = symbol;
  currentOverlayTimeframe = tf;

  if (normalizedMode === 'obs-transparent') {
    if (mt5Chart) { mt5Chart.destroy(); mt5Chart = null; }
    container.replaceChildren();
    return;
  }

  if (normalizedMode === 'tradingview') {
    if (mt5Chart) { mt5Chart.destroy(); mt5Chart = null; }
    // OANDA's XAUUSD feed prints 3 decimals and a volume pane; FOREXCOM shows the
    // same spot gold with 2 decimals and no volume bars, which reads cleaner on stream.
    const embedSymbol = TV_EMBED_SYMBOLS[symbol] || symbol;
    const directEmbedUrl = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(embedSymbol)}&interval=${tf}&theme=dark&style=1&timezone=Asia%2FHo_Chi_Minh&locale=vi_VN&backgroundColor=%230b101c&gridColor=rgba(255%2C255%2C255%2C0.06)&hide_side_toolbar=1&hide_top_toolbar=1&hide_legend=1&allow_symbol_change=0&save_image=0&withdateranges=0`;
    const existingIframe = container.querySelector('iframe');
    if (existingIframe) {
      if (existingIframe.src !== directEmbedUrl) existingIframe.src = directEmbedUrl;
    } else {
      container.replaceChildren();
      const iframe = document.createElement('iframe');
      iframe.id = 'tv_widget_iframe';
      iframe.src = directEmbedUrl;
      iframe.style.width = '100%';
      iframe.style.height = '100%';
      iframe.style.border = '0';
      iframe.style.display = 'block';
      iframe.setAttribute('allowtransparency', 'true');
      iframe.setAttribute('scrolling', 'no');
      container.appendChild(iframe);
    }
    return;
  }

  if (mt5Chart) {
    mt5Chart.setTheme(normalizedMode);
    mt5Chart.setSymbolAndTimeframe(symbol, tf, force);
  } else {
    mt5Chart = new Mt5ChartRenderer(container, {
      symbol,
      timeframe: tf,
      theme: normalizedMode,
      interactive: false
    });
  }
}

// Real XAU/USD spot reference.  Never fabricate a tick: the server fetches a
// cached keyless spot source and this renderer labels stale/unavailable data.
let currentGoldPrice = null;
let marketBias = 0;
let lastTugState = null;

async function refreshLiveGoldPrice() {
  const priceEl = $('forexCurrentPrice');
  const diffEl = $('forexPriceDiff');
  const pillEl = $('forexLivePricePill');
  const statusEl = $('forexStatusTag');
  if (!priceEl || !diffEl) return;
  try {
    const response = await fetch('/api/market/xauusd', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const quote = await response.json();
    const price = Number(quote?.price);
    if (!Number.isFinite(price) || price <= 0) throw new Error('Chưa có giá XAU/USD thực');

    const delta = Number.isFinite(Number(quote.change)) ? Number(quote.change) : null;
    const diffPct = Number.isFinite(Number(quote.changePercent)) ? Number(quote.changePercent) : null;
    const isUp = delta === null || delta === 0 ? null : delta > 0;
    const status = quote.status === 'fresh' ? 'fresh' : 'stale';
    currentGoldPrice = price;
    priceEl.textContent = price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    diffEl.textContent = delta === null
      ? '• VỪA ĐỒNG BỘ'
      : delta === 0
        ? '• KHÔNG ĐỔI / PHIÊN'
        : `${isUp ? '▲ +' : '▼ −'}${Math.abs(delta).toFixed(2)}${diffPct === null ? '' : ` (${isUp ? '+' : ''}${diffPct.toFixed(2)}%)`}`;
    diffEl.className = `price-diff ${isUp === false ? 'bear' : 'bull'}`;
    if (statusEl) {
      statusEl.textContent = status === 'fresh' ? '● XAU SPOT · 30s' : '⚠ GIÁ CŨ';
      statusEl.classList.toggle('is-warn', status !== 'fresh');
    }
    if (pillEl) {
      pillEl.title = `XAU/USD spot · nguồn ${quote.source || 'xaus.com'} · ${quote.asOf || 'đang cập nhật'}`;
      pillEl.classList.toggle('tick-up', isUp === true && delta !== 0);
      pillEl.classList.toggle('tick-down', isUp === false && delta !== 0);
    }

    const direction = isUp === false ? 'bear' : 'bull';
    const strength = delta === null ? 0 : Math.min(100, Math.round(Math.abs(delta) / Math.max(price * 0.00025, 0.01) * 100));
    marketBias = Math.max(-18, Math.min(18, marketBias * .45 + (direction === 'bull' ? 1 : -1) * strength * .24));
    const arena = $('tugArena');
    const signal = $('tugMarketSignal');
    if (arena) {
      arena.dataset.market = direction;
      arena.classList.toggle('market-fomo', strength >= 72);
    }
    if (signal) signal.textContent = delta === null
      ? '● XAU/USD SPOT ĐÃ ĐỒNG BỘ · CHỜ TICK KẾ TIẾP'
      : delta === 0
        ? '● XAU/USD SPOT ĐI NGANG · KHÔNG CÓ TICK MỚI'
      : `${direction === 'bull' ? '🟢 XAU SPOT TĂNG' : '🔴 XAU SPOT GIẢM'} · ${Math.abs(delta).toFixed(2)} USD / PHIÊN`;
    if (lastTugState) renderTugState(lastTugState, true);
  } catch (error) {
    priceEl.textContent = '—';
    diffEl.textContent = 'ĐANG CHỜ XAU/USD SPOT';
    diffEl.className = 'price-diff bear';
    if (statusEl) {
      statusEl.textContent = '⚠ CHƯA CÓ GIÁ';
      statusEl.classList.add('is-warn');
    }
    if (pillEl) pillEl.title = 'Chưa nhận được giá XAU/USD spot — không hiển thị giá mô phỏng.';
  }
}
refreshLiveGoldPrice();
setInterval(refreshLiveGoldPrice, 12000);

// ============================================================================
// 1. Bull vs Bear Tug of War (Kéo Co Đại Chiến) Controller
// ============================================================================
let victoryOverlayTimer = null;
function renderTugState(tug, visualOnly = false) {
  if (!tug) return;
  lastTugState = tug;

  const bullPower = Math.round(tug.bullPower || 0);
  const bearPower = Math.round(tug.bearPower || 0);
  const timeLeft = Math.max(0, Math.round(tug.timeLeftSec || 0));
  const ropePos = Number(tug.ropePosition || 0);
  if (tug.status === 'active' && !visualOnly) {
    // Final seconds feel visibly tighter even before the result is announced.
    hall.setMood(timeLeft <= 9 ? 'tense' : (ropePos >= 0 ? 'tug-bull' : 'tug-bear'), 3600);
  }

  if ($('bullForce')) $('bullForce').textContent = `Lực: ${bullPower.toLocaleString('vi-VN')} kg`;
  if ($('bearForce')) $('bearForce').textContent = `Lực: ${bearPower.toLocaleString('vi-VN')} kg`;

  if ($('tugTimer')) {
    $('tugTimer').textContent = tug.status === 'active' ? `${timeLeft}s` : (tug.status === 'finished' ? 'HẾT GIỜ' : 'CHỜ HIỆP');
  }

  // Dual power gauges
  const totalPower = bullPower + bearPower;
  let bullPct = 50, bearPct = 50;
  if (totalPower > 0) {
    bullPct = Math.round((bullPower / totalPower) * 100);
    bearPct = 100 - bullPct;
  }
  // Candle momentum nudges the rendered contest; real gift/comment scores
  // remain authoritative on the server and take priority in the base values.
  const visualNudge = Math.round(marketBias * .24);
  bullPct = Math.max(5, Math.min(95, bullPct + visualNudge));
  bearPct = 100 - bullPct;
  if ($('bullGauge')) $('bullGauge').style.width = `${bullPct}%`;
  if ($('bearGauge')) $('bearGauge').style.width = `${bearPct}%`;

  // Bronze Chain Track & Bagua Amulet Offset
  // Range: -100% to +100% maps to -380px to +380px
  const maxPixelOffset = 380;
  const visualRopePos = Math.max(-100, Math.min(100, ropePos + marketBias));
  const pixelOffset = (visualRopePos / 100) * maxPixelOffset;
  if ($('tugAmulet')) {
    $('tugAmulet').style.setProperty('--rope-offset', `${pixelOffset}px`);
  }
  if ($('baguaPos')) {
    $('baguaPos').textContent = `${visualRopePos > 0 ? '+' : ''}${Math.round(visualRopePos)}%`;
  }

  // Mascot dynamic scale based on power
  if ($('bullMascot') && $('bearMascot')) {
    const bullScale = 1 + Math.min(0.4, (bullPower / (bearPower + 100)) * 0.3);
    const bearScale = 1 + Math.min(0.4, (bearPower / (bullPower + 100)) * 0.3);
    $('bullMascot').style.transform = `scale(${bullScale})`;
    $('bearMascot').style.transform = `scale(${bearScale})`;
  }

  // Action toast banner
  if (tug.lastAction && $('tugActionText') && !visualOnly) {
    const act = tug.lastAction;
    $('tugActionText').textContent = `${act.nickname || 'Đạo hữu'}: +${act.powerAdded}kg (${act.label || (act.side === 'bull' ? 'Long' : 'Short')})`;
  }
}

function handleTugResult(res) {
  if (!res) return;
  const overlay = $('tugVictoryOverlay');
  if (!overlay) return;

  clearTimeout(victoryOverlayTimer);
  hall.setMood('celebrate', 7600);
  overlay.hidden = false;
  overlay.classList.remove('bull-victory', 'bear-victory', 'draw-victory');

  if (res.winner === 'bull') {
    overlay.classList.add('bull-victory');
    $('victoryIcon').textContent = '🐂';
    $('victoryHeadline').textContent = res.headline || 'BÒ HÚC BAY KHÁNG CỰ! NẾN XANH DỰNG CỘT!';
    tone('bull-win');
    particles.spawnGrandCeremonyRain();
  } else if (res.winner === 'bear') {
    overlay.classList.add('bear-victory');
    $('victoryIcon').textContent = '🐻';
    $('victoryHeadline').textContent = res.headline || 'GẤU TÁT SẬP BÀN CỜ! NẾN ĐỎ CẮM THẲNG XUỐNG!';
    tone('bear-win');
    particles.spawnBellWave(540, 750, 6);
  } else {
    overlay.classList.add('draw-victory');
    $('victoryIcon').textContent = '🕯️';
    $('victoryHeadline').textContent = res.headline || 'HAI PHE HÒA NHOÀI! RỦ NHAU RA ĐÊ HÓNG MÁT!';
    tone('bell');
  }

  if (res.mvp) {
    const titleTag = res.mvp.title ? `[${res.mvp.title}] ` : '';
    $('victoryMvp').textContent = `Phong Thần MVP: ${titleTag}${res.mvp.nickname} (+${Number(res.mvp.contributedPower || 0).toLocaleString()}kg)`;
  }

  victoryOverlayTimer = setTimeout(() => {
    overlay.hidden = true;
  }, 7500);
}

// ============================================================================
// 2. Wheel of Financial Karma (Vòng Xoay Định Mệnh Gồng Lỗ)
// ============================================================================
const WHEEL_SLOT_COUNT = 8;
const WHEEL_SLOTS_DATA = [
  { index: 0, title: 'X100 Đòn Bẩy', sub: 'Margin Call', color: '#4a1512', textColor: '#ffb3ba' },
  { index: 1, title: 'Gồng Lỗ', sub: 'Bất Tử', color: '#27170e', textColor: '#f3d28a' },
  { index: 2, title: 'Cắt Ngay', sub: 'Đáy Sàn', color: '#392113', textColor: '#ffe0b2' },
  { index: 3, title: 'Chốt Non', sub: '1 Pip', color: '#442a17', textColor: '#fff0cb' },
  { index: 4, title: 'Bơm Oxy', sub: 'Thần Tốc', color: '#162e24', textColor: '#a7f3d0' },
  { index: 5, title: 'Về Bờ', sub: 'Trong Mơ', color: '#2a1a1f', textColor: '#e9d5ff' },
  { index: 6, title: 'Tâm Bất Biến', sub: 'An Nhiên', color: '#3f2915', textColor: '#fde68a' },
  { index: 7, title: 'Cột Xanh', sub: 'Chọc Nóc', color: '#144633', textColor: '#6ee7b7' }
];

let currentWheelAngle = 0;
let wheelAnimationId = null;
let wheelDismissTimer = null;

function drawWheel(angle = 0) {
  const canvas = $('wheelCanvas');
  if (!canvas) return;
  const ctx2 = canvas.getContext('2d');
  const size = canvas.width;
  const center = size / 2;
  const radius = center - 8;

  ctx2.clearRect(0, 0, size, size);
  ctx2.save();
  ctx2.translate(center, center);
  ctx2.rotate((angle * Math.PI) / 180);

  const arc = (Math.PI * 2) / WHEEL_SLOT_COUNT;

  // Draw 8 sectors
  for (let i = 0; i < WHEEL_SLOT_COUNT; i++) {
    const slot = WHEEL_SLOTS_DATA[i];
    const startAngle = i * arc;
    const endAngle = startAngle + arc;

    ctx2.beginPath();
    ctx2.moveTo(0, 0);
    ctx2.arc(0, 0, radius, startAngle, endAngle);
    ctx2.closePath();

    ctx2.fillStyle = slot.color;
    ctx2.fill();

    // Antique bronze sector border
    ctx2.strokeStyle = '#ae854d';
    ctx2.lineWidth = 2.5;
    ctx2.stroke();

    // Slot labels
    ctx2.save();
    ctx2.rotate(startAngle + arc / 2);
    ctx2.textAlign = 'right';
    ctx2.fillStyle = slot.textColor || '#fff0cb';
    ctx2.font = 'bold 18px Georgia, serif';
    ctx2.fillText(slot.title, radius - 26, -5);
    ctx2.font = '14px "JetBrains Mono", monospace';
    ctx2.fillStyle = '#f3d28a';
    ctx2.fillText(slot.sub, radius - 26, 17);
    ctx2.restore();
  }

  // Outer bronze rim with studs
  ctx2.beginPath();
  ctx2.arc(0, 0, radius, 0, Math.PI * 2);
  ctx2.strokeStyle = '#f3d28a';
  ctx2.lineWidth = 5;
  ctx2.stroke();

  // Central Bagua hub
  ctx2.beginPath();
  ctx2.arc(0, 0, 48, 0, Math.PI * 2);
  ctx2.fillStyle = '#24140d';
  ctx2.fill();
  ctx2.strokeStyle = '#ae854d';
  ctx2.lineWidth = 4;
  ctx2.stroke();

  ctx2.font = '32px serif';
  ctx2.textAlign = 'center';
  ctx2.textBaseline = 'middle';
  ctx2.fillText('☯️', 0, 2);

  ctx2.restore();
}

function cubicBezierEasing(t, p1x = 0.15, p1y = 0.9, p2x = 0.25, p2y = 1.0) {
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;

  function sampleX(u) { return ((ax * u + bx) * u + cx) * u; }
  function sampleY(u) { return ((ay * u + by) * u + cy) * u; }

  let u = t;
  for (let i = 0; i < 6; i++) {
    const x2 = sampleX(u) - t;
    if (Math.abs(x2) < 1e-4) break;
    const d2 = (3 * ax * u + 2 * bx) * u + cx;
    if (Math.abs(d2) < 1e-4) break;
    u -= x2 / d2;
  }
  return sampleY(Math.max(0, Math.min(1, u)));
}

function spinWheel(result) {
  if (!result) return;
  const container = $('wheelContainer');
  if (!container) return;

  clearTimeout(wheelDismissTimer);
  if (wheelAnimationId) cancelAnimationFrame(wheelAnimationId);

  container.hidden = false;
  $('wheelOracle').hidden = true;

  // The pointer is at top (12 o'clock / -90° / 270°).
  // Slot i center is at i * 45° + 22.5°.
  // When rotated counter-clockwise by (angle - 270°), slot center aligns with pointer!
  const targetAngle = Number(result.finalAngle || 1800);
  const startAngle = currentWheelAngle % 360;
  const totalDelta = targetAngle - startAngle;
  const durationMs = 4500;
  const startTime = performance.now();
  let lastSector = Math.floor(startAngle / 45);

  function animateSpin(now) {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / durationMs);
    const eased = cubicBezierEasing(progress);
    const angle = startAngle + totalDelta * eased;

    // Detect sector notch crossing to play wood-click sound
    const currentSector = Math.floor(angle / 45);
    if (currentSector !== lastSector) {
      lastSector = currentSector;
      tone('wood-click');
    }

    currentWheelAngle = angle;
    // Rotate canvas so slot aligns under top pointer (270°)
    drawWheel(-angle + 270);

    if (progress < 1) {
      wheelAnimationId = requestAnimationFrame(animateSpin);
    } else {
      wheelAnimationId = null;
      // Revealed oracle result
      const oracle = $('wheelOracle');
      if (oracle) {
        oracle.hidden = false;
        $('oracleTitle').textContent = result.title || 'Vận Mệnh Đã Định';
        $('oracleQuote').textContent = `"${result.quote || 'Nhân quả tuần hoàn, nến xanh rồi sẽ tới!'}"`;
        $('oracleTrader').textContent = `Trader: ${result.nickname || 'Đạo Hữu'}`;
        const pts = Number(result.pointsAwarded || 0);
        $('oraclePoints').textContent = `${pts >= 0 ? '+' : ''}${pts} pts`;
      }
      tone(result.soundEffect || 'bell');

      wheelDismissTimer = setTimeout(() => {
        container.hidden = true;
      }, 6500);
    }
  }
  wheelAnimationId = requestAnimationFrame(animateSpin);
}

// Initial wheel canvas render
drawWheel(0);

// ============================================================================
// 3. Liquidity Hunt Siren (Còi Báo Động Quét Thanh Khoản)
// ============================================================================
let sirenAutoResolveTimer = null;
let sirenSynthInterval = null;
let stopLossLocalClicks = 0;

function spawnSirenDebris() {
  const layer = $('sirenDebrisLayer');
  if (!layer) return;
  layer.replaceChildren();

  const icons = ['🩴', '👒', '🩴', '📜', '👒'];
  for (let i = 0; i < 14; i++) {
    const el = document.createElement('div');
    el.className = 'siren-debris';
    el.textContent = icons[i % icons.length];
    const startX = Math.random() * 1080;
    const startY = Math.random() * 1920;
    const dx = (Math.random() - 0.5) * 800;
    const dy = (Math.random() - 0.5) * 800;
    const rot = (Math.random() * 720 - 360);
    const dur = 1.8 + Math.random() * 2.2;
    el.style.left = `${startX}px`;
    el.style.top = `${startY}px`;
    el.style.setProperty('--dx', `${dx}px`);
    el.style.setProperty('--dy', `${dy}px`);
    el.style.setProperty('--rot', `${rot}deg`);
    el.style.animationDuration = `${dur}s`;
    layer.append(el);
  }
}

function triggerSiren(alert) {
  if (!alert) return;
  const overlay = $('sirenOverlay');
  if (!overlay) return;

  clearTimeout(sirenAutoResolveTimer);
  if (sirenSynthInterval) clearInterval(sirenSynthInterval);

  overlay.hidden = false;
  hall.setMood('panic', Number(alert.durationMs || 15000));
  sirenDucked = true;
  updateMusic();

  if ($('sirenHeadline')) {
    $('sirenHeadline').textContent = alert.headline || '[BÁO ĐỘNG ĐỎ CẤP 12] CÁ MẬP QUÉT THANH KHOẢN HAI ĐẦU!';
  }
  if ($('sirenSubtext')) {
    $('sirenSubtext').textContent = alert.subtext || 'RÚT DÂY MẠNG GẤP · KHÔNG BẮT ĐÁY · NGỒI YÊN GIỮ TÂM!';
  }

  stopLossLocalClicks = 0;
  if ($('minigameClicks')) {
    $('minigameClicks').textContent = 'Đã giữ: 0/15 lần (Nhận Bàn Tay Kim Cương +50đ)';
  }

  spawnSirenDebris();

  // Siren audio loop
  tone('siren');
  sirenSynthInterval = setInterval(() => {
    tone('siren');
  }, 1200);

  const durationMs = Number(alert.durationMs || 15000);
  sirenAutoResolveTimer = setTimeout(() => {
    resolveSiren();
  }, durationMs);
}

function resolveSiren(peace) {
  const overlay = $('sirenOverlay');
  if (overlay) overlay.hidden = true;

  clearTimeout(sirenAutoResolveTimer);
  if (sirenSynthInterval) {
    clearInterval(sirenSynthInterval);
    sirenSynthInterval = null;
  }

  sirenDucked = false;
  hall.setMood('celebrate', 2200);
  updateMusic();
  tone('bell');

  if (peace?.headline) {
    showBreakingNews({
      headline: peace.headline,
      sound: 'bell',
      durationMs: 5000
    });
  }
}

// Stop Loss minigame button handler
if ($('btnStopLoss')) {
  $('btnStopLoss').onclick = () => {
    stopLossLocalClicks++;
    tone('chime');
    send('siren_stop_loss', { userId: self || 'overlay' });
    if ($('minigameClicks')) {
      if (stopLossLocalClicks >= 15) {
        $('minigameClicks').textContent = '💎 BÀN TAY KIM CƯƠNG ĐẠT ĐƯỢC! (+50 Điểm Kỷ Luật) 💎';
        $('minigameClicks').style.color = '#10b981';
      } else {
        $('minigameClicks').textContent = `Đã giữ: ${stopLossLocalClicks}/15 lần`;
      }
    }
  };
}

// ============================================================================
// 4. Wall Street Breaking News & Continuous Ticker Bar
// ============================================================================
let breakingNewsTimer = null;
function showBreakingNews(news) {
  if (!news) return;
  const popup = $('breakingNewsPopup');
  if (!popup) return;

  clearTimeout(breakingNewsTimer);
  popup.hidden = false;
  hall.setMood('news', Number(news.durationMs || 6000));

  if ($('breakingNewsBody')) {
    $('breakingNewsBody').textContent = news.headline || 'Bản tin tài chính chấn động!';
  }
  if ($('breakingNewsTime')) {
    $('breakingNewsTime').textContent = new Date().toLocaleTimeString('vi-VN');
  }

  tone(news.sound || 'breaking-news');

  // Also prepend to ticker track
  addTickerItem(news.headline);

  const dur = Number(news.durationMs || 6000);
  breakingNewsTimer = setTimeout(() => {
    popup.hidden = true;
  }, dur);
}

function addTickerItem(text) {
  if (!text || !$('tickerTrack')) return;
  const item = document.createElement('span');
  item.className = 'ticker-item';
  item.textContent = text;
  $('tickerTrack').prepend(item);
  // Keep track bounded
  while ($('tickerTrack').children.length > 20) {
    $('tickerTrack').lastElementChild.remove();
  }
}

function renderTickerItems(items = []) {
  const track = $('tickerTrack');
  if (!track || !items.length) return;
  track.replaceChildren();
  items.forEach(text => {
    const item = document.createElement('span');
    item.className = 'ticker-item';
    item.textContent = text;
    track.append(item);
  });
}

// ============================================================================
// 5. High-Impact Social Celebrations (Follower Greeting & 1000+ Likes Feast)
// ============================================================================
let thousandLikesTimeout = null;
function handleThousandLikesCelebration(data) {
  const name = data?.nickname || 'Trader Bản Lĩnh';
  const count = Number(data?.likeCount || 1000);
  const popup = $('thousandLikesPopup');
  if (!popup) return;

  $('likesDonorName').textContent = name;
  $('likesCountBadge').textContent = `+${count.toLocaleString('vi-VN')} TIM`;
  popup.hidden = false;
  popup.classList.add('active');

  // Trigger grand colorful heart fountain across stage
  if (particles && typeof particles.spawnHeartFountain === 'function') {
    particles.spawnHeartFountain(540, 1350, 36);
  }

  // Chime bell & speak polite, joyful thank-you TTS (deduplicated across broadcast + activity state)
  tone('like');
  if (voiceEngine && typeof voiceEngine.speakThousandLikes === 'function' && shouldSpeakCelebration(`likes:${name}:${count}`)) {
    voiceEngine.speakThousandLikes(name, count);
  }

  if (thousandLikesTimeout) clearTimeout(thousandLikesTimeout);
  thousandLikesTimeout = setTimeout(() => {
    popup.classList.remove('active');
    setTimeout(() => { popup.hidden = true; }, 600);
  }, 5000);
}

let followerTimeout = null;
function handleNewFollowerCelebration(data) {
  const name = data?.nickname || 'Trader Mới';
  const popup = $('newFollowerPopup');
  if (!popup) return;

  $('followerName').textContent = name;
  popup.hidden = false;
  popup.classList.add('active');

  // Pleasant bell tone
  tone('like');

  // Follower voice greeting (deduplicated across broadcast + activity state)
  if (voiceEngine && typeof voiceEngine.speakFollow === 'function' && shouldSpeakCelebration(`follow:${name}`)) {
    voiceEngine.speakFollow(name, true);
  }

  if (followerTimeout) clearTimeout(followerTimeout);
  followerTimeout = setTimeout(() => {
    popup.classList.remove('active');
    setTimeout(() => { popup.hidden = true; }, 500);
  }, 4500);
}

// ============================================================================
// 5B. Smooth Sequential Trader Walk-in (Từng người đi vào phố thị)
// ============================================================================
const walkInQueue = [];
let isWalkInActive = false;
let walkInAnimFrame = null;
let guestEntranceTimer = null;

function showGuestEntrance(data = {}) {
  const cue = $('guestEntrance');
  if (!cue) return;
  $('guestEntranceName').textContent = data.nickname || data.name || 'Trader mới';
  $('guestEntranceText').textContent = data.actionText || 'đang kéo ghế vào Xóm Trade';
  clearTimeout(guestEntranceTimer);
  cue.hidden = false;
  // Restart the animation for back-to-back arrivals.
  cue.style.animation = 'none';
  void cue.offsetWidth;
  cue.style.animation = '';
  hall.setMood('welcome', 3500);
  guestEntranceTimer = setTimeout(() => { cue.hidden = true; }, 4300);
}

function triggerTraderWalkIn(data = {}) {
  if (!data) return;
  // Joins get the in-street welcome walk (hall.js); only follows use this cue.
  if (data.kind === 'join' || data.kind === 'auto-join') return;
  showGuestEntrance(data);
  walkInQueue.push(data);
  if (!isWalkInActive && (!state || !state.current)) {
    processNextTraderWalkIn();
  }
}

function processNextTraderWalkIn() {
  if (walkInQueue.length === 0) {
    isWalkInActive = false;
    return;
  }
  // If a server ritual job is actively rendering, hold queue
  if (state && state.current) {
    setTimeout(processNextTraderWalkIn, 800);
    return;
  }

  isWalkInActive = true;
  const item = walkInQueue.shift();
  const name = (item.nickname || item.name || 'Trader Bản Lĩnh').trim();
  const actionText = item.actionText || 'Kéo ghế vào Xóm Trade · Chuẩn bị vào lệnh';
  const wish = item.wish || 'Chúc anh em gồng lệnh xanh mướt!';

  const walker = $('walker');
  const spritesContainer = $('sprites');
  const nameEl = $('name');
  const actionEl = $('action');
  const wishEl = $('wish');
  const avatarEl = $('avatar');
  const initialEl = $('initial');

  if (!walker || !spritesContainer) {
    isWalkInActive = false;
    setTimeout(processNextTraderWalkIn, 400);
    return;
  }

  // Calculate variant
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash) + name.charCodeAt(i) | 0;
  const variant = Math.abs(hash) % 12;

  // Build character sprites
  spritesContainer.replaceChildren();
  const walkSprites = [];
  for (let i = 0; i < 8; i++) {
    const frame = createPose(i, 330, variant);
    if (i === 0 || i === 3) frame.classList.add('active');
    spritesContainer.append(frame);
    walkSprites.push(frame);
  }

  if (nameEl) nameEl.textContent = name;
  if (actionEl) actionEl.textContent = actionText;
  if (wishEl) wishEl.textContent = wish;
  if (initialEl) {
    initialEl.textContent = name.slice(0, 1).toUpperCase();
    initialEl.hidden = false;
  }
  if (avatarEl) {
    if (item.avatar) {
      avatarEl.src = item.avatar;
      avatarEl.hidden = false;
      if (initialEl) initialEl.hidden = true;
    } else {
      avatarEl.hidden = true;
      if (initialEl) initialEl.hidden = false;
    }
  }

  walker.hidden = false;
  walker.removeAttribute('hidden');
  walker.style.display = 'block';

  const startTime = performance.now();
  const walkDuration = 2200; // 2.2s walking forward along the street
  const totalDuration = 4200; // 4.2s total presentation

  function animateWalk(now) {
    // If a server job arrives, release walker to server frame()
    if (state && state.current) {
      isWalkInActive = false;
      return;
    }

    const elapsed = now - startTime;
    if (elapsed >= totalDuration) {
      walker.hidden = true;
      walker.style.display = 'none';
      isWalkInActive = false;
      // Stagger entrance: 400ms pause before next person walks in
      setTimeout(processNextTraderWalkIn, 400);
      return;
    }

    const t = Math.min(1, elapsed / walkDuration);
    // Smooth quadratic ease-out approach from y: 1560 down to y: 1000
    const approach = 1 - Math.pow(1 - t, 2.5);
    const y = 1560 - approach * 560;
    const scale = 1.15 - approach * 0.15;
    const opacity = elapsed < 300 ? (elapsed / 300) : (elapsed > totalDuration - 600 ? (totalDuration - elapsed) / 600 : 1);
    const bob = t < 1 ? Math.sin(elapsed / 160 * Math.PI) * 4 : 0;

    walker.style.top = `${y + bob}px`;
    walker.style.transform = `translateX(-50%) scale(${scale})`;
    walker.style.opacity = Math.max(0, Math.min(1, opacity));

    const isWalking = t < 1;
    const poseIndex = isWalking ? (Math.floor(elapsed / 250) % 2 === 0 ? 0 : 1) : 3;
    walkSprites.forEach((sp, idx) => sp.classList.toggle('active', idx === poseIndex));

    walkInAnimFrame = requestAnimationFrame(animateWalk);
  }

  walkInAnimFrame = requestAnimationFrame(animateWalk);
}

// ============================================================================
// 6. Street Market Comedy Slapstick & Solemn Trader Legend Proclamation
// ============================================================================
const COMEDY_SCENARIOS = [
  {
    type: 'wife_chase',
    title: 'PHIÊN XỬ TỘI NHỒI LỆNH X100',
    chaserName: 'Vợ Sư Tử',
    chaserEmoji: '👩‍🦰🧹',
    runnerName: 'Chồng Gồng Lỗ',
    runnerEmoji: '🏃‍♂️💨',
    dialogue: 'Đứng lại! Đã bảo đừng có nhồi lệnh x100 rồi mà không nghe!',
    shout: 'Cháy tài khoản thì ra đê mà ngủ nghe chưa!! 🧹💥',
    direction: 'rtl',
    particle: 'broom',
    sound: 'chicken',
    roles: [
      { title: 'Bị cáo Gồng Lỗ', prop: '📉', voiceMode: 'male' },
      { title: 'Chủ tọa Xóm Trade', prop: '⚖️', voiceMode: 'male' },
      { title: 'Vợ Sư Tử Cầm Chổi', prop: '🧹', voiceMode: 'female' }
    ],
    voteLabels: ['Cho gồng thêm 5p', 'Tịch thu ví vợ giữ'],
    beats: [
      { actor: 2, chase: '', text: 'Bắt quả tang {A} giấu quỹ đen nhồi vàng x100 không cắt lỗ hả?!', crowd: ['Trời ơi {A} toang rồi!', 'Giấu quỹ đen kìa anh em!', 'Cất cái điện thoại lẹ {A} ơi!'] },
      { actor: 0, chase: 'chase-right', text: 'Vợ ơi bình tĩnh! Nến sắp rút chân rồi, cho anh gồng nốt cây M15 này thôi!', crowd: ['Chạy vòng quanh sạp trà đá mau!', 'Cố lên {A}, nến xanh đang nhú!', 'Haha chạy rớt dép luôn kìa!'] }
    ],
    verdictWin1: 'Hội đồng Xóm Trade biểu quyết tha bổng {A} thêm năm phút gồng về bờ, cả xóm vỗ tay!',
    verdictWin2: 'Tòa tuyên phạt {A} giao mật khẩu ví cho {C} giữ một tuần chống táy máy!'
  },
  {
    type: 'chicken_dog',
    title: 'ĐẠI NÁO ĐÀN GÀ CẦU NẾN',
    chaserName: 'Chó Vàng Đu Đỉnh',
    chaserEmoji: '🐕💨',
    runnerName: 'Đàn Gà Cháy Lệnh',
    runnerEmoji: '🐔🐔🐔',
    dialogue: 'Gâu gâu! Cứu với! Nến đỏ quét thanh lý gà chó bay loạn xạ rồi!',
    shout: 'Cục ta cục tác! Chạy ngay đi trước khi cá mập nuốt chửng! 🐔💥',
    direction: 'ltr',
    particle: 'chicken',
    sound: 'chicken',
    roles: [
      { title: 'Gà Cầu Nến Xanh', prop: '🐔', voiceMode: 'male' },
      { title: 'Trưởng Thôn Soi Chart', prop: '🕯️', voiceMode: 'male' },
      { title: 'Chó Vàng Đu Đỉnh', prop: '🐕', voiceMode: 'female' }
    ],
    voteLabels: ['Thắp thêm nhang xanh', 'Cắt lỗ chạy lấy người'],
    beats: [
      { actor: 2, chase: '', text: 'Gâu gâu! Ai xúi {A} gáy sớm lúc nến chưa đóng cửa làm sập cả đàn vậy?!', crowd: ['Lông gà bay ngập phố rồi!', 'Tại {A} gáy sớm đó!', 'Cẩn thận cá mập rình sau lưng!'] },
      { actor: 0, chase: 'chase-left', text: 'Cục tác oan quá! Tôi chỉ vừa khấn nhẹ mà {C} sủa giật cả cây nến H1!', crowd: ['Ai cứu con gà kia với!', 'Khấn nhầm hướng Gấu rồi ông ơi!', 'Hội dưới xóm cười té ghế!'] }
    ],
    verdictWin1: 'Trưởng thôn {B} chốt kèo thắp ba nén nhang hương trầm giúp {A} và cả xóm đổi vận xanh!',
    verdictWin2: 'Biểu quyết thông qua: phạt {A} úp mặt vào bảng nến chờ đúng tín hiệu mới được gáy!'
  },
  {
    type: 'tea_debt',
    title: 'PHIÊN TÒA SẠP TRÀ ĐÁ 15K',
    chaserName: 'Bà Chủ Quán Nước',
    chaserEmoji: '👵🩴',
    runnerName: 'Thánh All-in',
    runnerEmoji: '🏃‍♂️💦',
    dialogue: 'Này ông kia! Uống hết 3 ấm trà đá gồng lỗ định quịt nợ à!',
    shout: 'Trả 15 nghìn tiền trà đá rồi hãy mơ làm triệu phú USD! 🩴💨',
    direction: 'rtl',
    particle: 'slipper',
    sound: 'slapstick_run',
    roles: [
      { title: 'Thánh All-in Ghi Sổ', prop: '🍵', voiceMode: 'male' },
      { title: 'Trọng Tài Bàn Cờ', prop: '🥢', voiceMode: 'male' },
      { title: 'Bà Bảy Chủ Quán', prop: '🩴', voiceMode: 'female' }
    ],
    voteLabels: ['Cho ghi nợ tới tối', 'Rút dép truy thu liền'],
    beats: [
      { actor: 2, chase: '', text: 'Ối làng nước ơi! Ông {A} ngồi soi chart từ sáng uống ba ấm trà đá rồi định chuồn à?!', crowd: ['15 nghìn cũng khất là sao!', 'Bà Bảy cầm dép tổ ong rồi!', 'Cả xóm ra làm chứng kìa!'] },
      { actor: 0, chase: 'chase-right', text: 'Bà Bảy cho con khất tới lúc vàng phá đỉnh, lát chốt lời con bao trà đá cả xóm luôn!', crowd: ['Hứa lèo quen mặt nha {A}!', 'Lát xanh thật nhớ khao đó!', 'Né chiếc dép bay kìa trời!'] }
    ],
    verdictWin1: 'Trọng tài {B} bảo lãnh cho {A} ghi sổ tới cuối phiên tối nay, cả xóm làm chứng!',
    verdictWin2: 'Bà Bảy {C} thắng áp đảo! Phạt {A} ngồi rửa ly trà đá bù công soi nến miễn phí!'
  },
  {
    type: 'modem_rescue',
    title: 'BIỆT ĐỘI RÚT PHÍCH WI-FI',
    chaserName: 'Kỹ Thuật Viễn Thông',
    chaserEmoji: '👨‍🔧🔌',
    runnerName: 'Trader Nghiện Cào Phím',
    runnerEmoji: '🏃‍♂️⚡',
    dialogue: 'Cắt mạng! Cắt Wi-Fi khẩn cấp để cứu tài khoản cho ông này!',
    shout: 'Rút phích cắm ngay! Rút modem là phương pháp stop-loss tối thượng! ⚡🔌',
    direction: 'ltr',
    particle: 'zap',
    sound: 'dog_bark',
    roles: [
      { title: 'Trader Cào Phím 24/7', prop: '⌨️', voiceMode: 'male' },
      { title: 'Tổng Chỉ Huy Xóm', prop: '🛡️', voiceMode: 'female' },
      { title: 'Kỹ Thuật Cắt Cáp', prop: '🔌', voiceMode: 'male' }
    ],
    voteLabels: ['Cắm lại 4G cào tiếp', 'Rút phích bảo vệ ví'],
    beats: [
      { actor: 2, chase: '', text: 'Báo động! {A} đang định vào mười lệnh liên hoàn lúc tin nóng, tôi mang kìm tới cắt cáp cứu ví!', crowd: ['Cắt lẹ anh ơi!', 'Đừng để {A} bấm chuột nữa!', 'Mạng lag là cứu cánh đó!'] },
      { actor: 0, chase: 'chase-left', text: 'Khoan đã {C}! Tay tôi tự bấm chứ tôi không có muốn đâu, thả dây mạng ra!', crowd: ['Tay nhanh hơn não rồi!', 'Giữ chặt bàn phím của {A} lại!', 'Rút nguồn là phương pháp tối thượng!'] }
    ],
    verdictWin1: 'Cộng đồng chiều lòng cho {A} thử một lệnh siêu nhỏ 0.01 lot đặt stop-loss đàng hoàng!',
    verdictWin2: 'Toàn xóm đồng thuận rút phích cắm mười lăm giây, giữ an toàn tài khoản cho {A}!'
  },
  {
    type: 'court_sl',
    title: 'XÉT XỬ TỘI BỎ STOP-LOSS',
    chaserName: 'Bao Công Xóm Trade',
    chaserEmoji: '⚖️👨‍⚖️',
    runnerName: 'Tay Kim Cương Mõm',
    runnerEmoji: '💎😅',
    dialogue: 'Người đâu! Đưa kẻ chuyên xóa stop-loss lúc nến đảo chiều ra đối chất!',
    shout: 'Khai thật đi! Lúc gồng âm sao tay không run mà lúc lời hai pip đã chốt?! ⚖️💥',
    direction: 'rtl',
    particle: 'zap',
    sound: 'slapstick_run',
    roles: [
      { title: 'Bị Cáo Xóa SL', prop: '🩹', voiceMode: 'male' },
      { title: 'Bao Công Phố Trade', prop: '⚖️', voiceMode: 'male' },
      { title: 'Công Tố Viên', prop: '📜', voiceMode: 'female' }
    ],
    voteLabels: ['Giảm án cho cơ hội', 'Phạt gõ 100 lần SL'],
    beats: [
      { actor: 2, chase: '', text: 'Trình công đường! {A} vừa thấy giá chạm gần chốt lỗ liền lén tay kéo đi chỗ khác!', crowd: ['Quen quá quen luôn!', 'Bị bắt bài tẩy rồi {A} ơi!', 'Kéo SL đi xa là bài ruột xóm mình!'] },
      { actor: 0, chase: 'chase-right', text: 'Oan cho bị cáo! Tại con chuột nó trượt chứ tôi tuyệt đối tôn trọng kỷ luật thị trường!', crowd: ['Đổ thừa con chuột kìa haha!', 'Con chuột này chắc biết gồng lỗ!', 'Phạt ly trà chanh công đường đi!'] }
    ],
    verdictWin1: 'Bao Công {B} xét thấy {A} thành khẩn, tạm tha với điều kiện nhắc cả xóm đặt SL!',
    verdictWin2: 'Công đường tuyên y án: {A} phải thề từ nay đặt stop-loss ngay khi vừa mở lệnh!'
  },
  {
    type: 'teahouse_audit',
    title: 'SAO KÊ KÈO MÕM XÓM TRADE',
    chaserName: 'Thanh Tra Lịch Sử',
    chaserEmoji: '🔍📋',
    runnerName: 'Thầy Phán Đỉnh Đáy',
    runnerEmoji: '🧙‍♂️💨',
    dialogue: 'Mở lịch sử lệnh thật ra đây! Ai hô ăn trăm pip mỗi ngày mau trình sao kê!',
    shout: 'Bắt được rồi! Tài khoản toàn đánh demo mà đi phán kèo như thần! 🔍💥',
    direction: 'ltr',
    particle: 'coin',
    sound: 'chicken',
    roles: [
      { title: 'Thầy Phán Kèo Mõm', prop: '🎩', voiceMode: 'male' },
      { title: 'Ông Bụt Kiểm Toán', prop: '🔍', voiceMode: 'male' },
      { title: 'Fan Bóc Phốt', prop: '📢', voiceMode: 'female' }
    ],
    voteLabels: ['Tin thầy thêm lần nữa', 'Chụp ảnh lịch sử liền'],
    beats: [
      { actor: 2, chase: '', text: 'Bớ người ta! {A} sáng giờ khoe thắng đậm mà lúc kiểm tra lại bật nhầm ví demo!', crowd: ['Úi dồi ôi lộ tẩy rồi!', 'Demo thì ai chả thành tỷ phú!', 'Mời thầy {A} lên giải trình!'] },
      { actor: 0, chase: 'chase-left', text: 'Khụ khụ! Đánh thử demo để giữ tâm bất biến giữa dòng đời biến động thôi mà {C}!', crowd: ['Lý do quá thuyết phục luôn!', 'Cười xỉu với văn của {A}!', 'Thầy bẻ lái gắt hơn vàng ra tin!'] }
    ],
    verdictWin1: 'Ông Bụt {B} ghi nhận sự hài hước của {A}, nhắc nhẹ anh em xem bio nếu muốn hoàn phí thật!',
    verdictWin2: 'Hội đồng {B} chốt phạt {A} kể một chuyện cười làm dịu tâm lý cho cả xóm đang soi nến!'
  }
];

const TRADER_LEGENDS = [
  {
    author: 'CZ Binance',
    title: 'Đồng sáng lập & Cựu CEO Binance',
    quote: 'If you cannot hold, you will not be rich! Nếu các vị không có bản lĩnh gồng lệnh qua giông bão, đừng bao giờ mơ mộng chạm tay vào đỉnh cao tài chính! Hãy ghi nhớ quy tắc số 4: Bỏ ngoài tai mọi FUD và bảo vệ tài khoản!',
    badge: '💎'
  },
  {
    author: 'Jesse Livermore',
    title: 'Huyền thoại Phố Wall · Đại hiệp Đầu cơ',
    quote: 'Tiền kiếm được trên thị trường tài chính là nhờ vào sự kiên nhẫn ngồi yên chờ đợi thời cơ, chứ tuyệt đối không phải do cào phím mỗi phút mỗi giây! Đừng bao giờ tranh cãi với bảng giá, thị trường không bao giờ sai!',
    badge: '📜'
  },
  {
    author: 'George Soros',
    title: 'Phù thủy Quản lý Quỹ · Bậc thầy Vĩ mô',
    quote: 'Trong giao dịch, việc các bạn đúng hay sai hoàn toàn không quan trọng! Điều cốt tử là khi đúng các bạn kiếm được bao nhiêu tiền, và khi sai các bạn chịu mất bao nhiêu pip!',
    badge: '🎯'
  },
  {
    author: 'Warren Buffett',
    title: 'Nhà tiên tri xứ Omaha · Chủ tịch Berkshire Hathaway',
    quote: 'Tôi xin long trọng nhắc lại hai chân lý bất biến: Nguyên tắc số 1 là không bao giờ để cháy sạch vốn. Nguyên tắc số 2 là khi chuẩn bị nhồi lệnh thì hãy mở lại nguyên tắc số 1!',
    badge: '🏛️'
  },
  {
    author: 'Satoshi Nakamoto',
    title: 'Nhà sáng lập Bitcoin · Bậc thầy Ẩn danh',
    quote: 'Nếu các bạn không hiểu hoặc không tin vào bản chất của mạng lưới phi tập trung, tôi thành thật không có đủ thời gian để đứng đây giải thích cho các bạn đâu!',
    badge: '⚡'
  },
  {
    author: 'Jerome Powell',
    title: 'Chủ tịch Cục Dự trữ Liên bang Mỹ (FED)',
    quote: 'Chúng tôi sẽ kiên quyết theo dõi dữ liệu kinh tế và duy trì lãi suất ở mức hạn chế cho đến khi lạm phát được kiểm soát. Các vị hãy chuẩn bị tinh thần đón nhận những đợt rung lắc!',
    badge: '🦅'
  }
];

let comedyTimeout = null;
let grandComedyTimers = [];
let grandComedyCountdownInterval = null;
let isComedyRunning = false;
let activeComedyVote = { active: false, left: 0, right: 0 };

function fillComedyTemplate(str, cast) {
  return String(str || '')
    .replace(/\{A\}/g, cast[0]?.name || 'Trader A')
    .replace(/\{B\}/g, cast[1]?.name || 'Trưởng Thôn')
    .replace(/\{C\}/g, cast[2]?.name || 'Bà Bảy');
}

function updateComedyVoteUI() {
  const leftEl = $('theaterVoteLeftCount');
  const rightEl = $('theaterVoteRightCount');
  const fillEl = $('theaterVoteFillLeft');
  if (leftEl) leftEl.textContent = String(activeComedyVote.left);
  if (rightEl) rightEl.textContent = String(activeComedyVote.right);
  const total = activeComedyVote.left + activeComedyVote.right;
  const pct = total > 0 ? Math.max(12, Math.min(88, Math.round((activeComedyVote.left / total) * 100))) : 50;
  if (fillEl) fillEl.style.width = `${pct}%`;
}

function applyComedyVote(side, nickname = '') {
  if (!activeComedyVote.active) return;
  if (Number(side) === 1) activeComedyVote.left += 1;
  else if (Number(side) === 2) activeComedyVote.right += 1;
  else return;
  updateComedyVoteUI();
  try {
    if (particles && typeof particles.spawnComedyBursts === 'function') {
      particles.spawnComedyBursts('coin', Number(side) === 1 ? 300 : 780, 620, 8);
    }
  } catch {}
  if (nickname) {
    const strip = $('theaterDialogueStrip');
    if (strip && !strip.dataset.lockedVerdict) {
      strip.textContent = `📣 ${nickname} vừa gõ ${side} bênh Phe ${side === 1 ? '1' : '2'}!`;
    }
  }
}

function clearGrandComedyState() {
  if (comedyTimeout) {
    clearTimeout(comedyTimeout);
    comedyTimeout = null;
  }
  grandComedyTimers.forEach(t => clearTimeout(t));
  grandComedyTimers = [];
  if (grandComedyCountdownInterval) {
    clearInterval(grandComedyCountdownInterval);
    grandComedyCountdownInterval = null;
  }
  activeComedyVote.active = false;
  isComedyRunning = false;

  const chartBoard = $('forexChartBoard');
  if (chartBoard) chartBoard.classList.remove('chart-comedy-paused');
  const theaterStage = $('comedyTheaterStage');
  if (theaterStage) theaterStage.hidden = true;
  const strip = $('theaterDialogueStrip');
  if (strip) delete strip.dataset.lockedVerdict;

  hall.setComedyStageState?.([], false);
  syncSpotlightFocus?.();
  const layer = $('streetComedyLayer');
  const track = $('comedyTrack');
  const banner = $('comedyTopBanner');
  if (track) track.replaceChildren();
  if (banner) banner.hidden = true;
  if (layer) layer.hidden = true;
}

function runMergedTheaterComedy(scenario, hideChartMs = 18500) {
  const theaterStage = $('comedyTheaterStage');
  const chartBoard = $('forexChartBoard');
  const castRow = $('theaterCastRow');
  if (!theaterStage || !castRow) return false;

  const durationMs = Math.max(12000, Math.min(28000, Number(hideChartMs) || 18500));
  isComedyRunning = true;

  // Pause/fade chart smoothly without unmounting Mt5ChartRenderer
  if (chartBoard) chartBoard.classList.add('chart-comedy-paused');
  theaterStage.hidden = false;
  theaterStage.removeAttribute('hidden');
  syncSpotlightFocus?.();

  const titleEl = $('theaterTitle');
  const countEl = $('theaterCountdown');
  const voteLeftLabel = $('theaterVoteLeftLabel');
  const voteRightLabel = $('theaterVoteRightLabel');
  const stripEl = $('theaterDialogueStrip');

  const cast = typeof hall?.getComedyCast === 'function'
    ? hall.getComedyCast(3)
    : [
        { seatIndex: 22, rank: 23, name: 'Ẩn Sĩ Trader', avatar: '', variant: 12, coins: 0, isAmbient: true },
        { seatIndex: 26, rank: 27, name: 'Gà Cầu Nến', avatar: '', variant: 15, coins: 0, isAmbient: true },
        { seatIndex: 19, rank: 20, name: 'Bác Ba Phi', avatar: '', variant: 13, coins: 0, isAmbient: true }
      ];
  hall.setComedyStageState?.(cast.map(c => c.seatIndex), true);
  hall.setMood?.('comedy', durationMs);

  activeComedyVote = { active: true, left: 1, right: 1 };
  updateComedyVoteUI();
  if (titleEl) titleEl.textContent = scenario.title || 'SÂN KHẤU XÓM TRADE';
  if (voteLeftLabel) voteLeftLabel.textContent = scenario.voteLabels?.[0] || 'Phe 1';
  if (voteRightLabel) voteRightLabel.textContent = scenario.voteLabels?.[1] || 'Phe 2';

  let remainingSec = Math.ceil(durationMs / 1000);
  if (countEl) countEl.textContent = `⏱ Chart mở lại sau ${remainingSec}s`;
  grandComedyCountdownInterval = setInterval(() => {
    remainingSec = Math.max(0, remainingSec - 1);
    if (countEl) countEl.textContent = remainingSec > 0 ? `⏱ Chart mở lại sau ${remainingSec}s` : '📊 Đang mở lại chart...';
  }, 1000);

  // Render all 3 real #hall character sprites on the upper theater stage
  castRow.className = 'theater-cast-row';
  castRow.replaceChildren();
  const actorSlots = cast.map((actor, idx) => {
    const role = scenario.roles?.[idx] || { title: 'Cư Dân Xóm', prop: '🎭', voiceMode: 'male' };
    const slotEl = document.createElement('div');
    slotEl.className = 'theater-actor-slot';

    const bubbleEl = document.createElement('div');
    bubbleEl.className = 'theater-speech-bubble';

    const stageWrap = document.createElement('div');
    stageWrap.className = 'theater-actor-stage';
    const propEl = document.createElement('span');
    propEl.className = 'theater-actor-prop';
    propEl.textContent = role.prop || '🎭';
    const sprite = createPose(3, 200, actor.variant);
    sprite.classList.add('active');
    stageWrap.append(sprite, propEl);

    const badgeEl = document.createElement('div');
    badgeEl.className = 'theater-actor-badge';
    const avEl = document.createElement('span');
    avEl.className = 'theater-actor-avatar';
    avEl.textContent = (actor.name || 'T').slice(0, 1).toUpperCase();
    if (actor.avatar) {
      try {
        const img = new Image();
        img.src = actor.avatar;
        img.alt = '';
        img.onerror = () => img.remove();
        avEl.replaceChildren(img);
      } catch {}
    }
    const metaEl = document.createElement('div');
    metaEl.className = 'theater-actor-meta';
    const nameStrong = document.createElement('strong');
    nameStrong.textContent = actor.name;
    const roleSmall = document.createElement('small');
    roleSmall.textContent = role.title;
    metaEl.append(nameStrong, roleSmall);
    badgeEl.append(avEl, metaEl);

    slotEl.append(bubbleEl, stageWrap, badgeEl);
    castRow.appendChild(slotEl);
    return { slotEl, bubbleEl, role, actor };
  });

  const focusBeat = (actorIdx, rawLine, crowdLines = [], chaseClass = '') => {
    const line = fillComedyTemplate(rawLine, cast);
    actorSlots.forEach((entry, i) => {
      const isSpk = i === actorIdx;
      entry.slotEl.classList.toggle('is-speaking', isSpk);
      if (isSpk) {
        entry.bubbleEl.textContent = line;
        entry.slotEl.classList.add('has-line');
      }
    });
    castRow.className = `theater-cast-row${chaseClass ? ` ${chaseClass}` : ''}`;
    if (stripEl) stripEl.textContent = `${actorSlots[actorIdx]?.actor?.name || 'Diễn viên'}: "${line}"`;
    try {
      if (voiceEngine && typeof voiceEngine.speakComedyDialogue === 'function') {
        voiceEngine.speakComedyDialogue(line, { voiceMode: actorSlots[actorIdx]?.role?.voiceMode || 'auto' });
      }
    } catch {}
    if (crowdLines.length) {
      hall.triggerCrowdComedy?.(crowdLines.map(l => fillComedyTemplate(l, cast)));
    }
  };

  // Beat 1 (t=0): Opening challenge + upward crowd wave from #hall below
  const b0 = scenario.beats?.[0];
  if (b0) {
    focusBeat(b0.actor, b0.text, b0.crowd, b0.chase);
    try { tone(scenario.sound || 'slapstick_run'); } catch {}
  }

  // Ambient viewer vote nudge so bar feels alive even before real chat votes arrive
  grandComedyTimers.push(setTimeout(() => {
    applyComedyVote(Math.random() < 0.5 ? 1 : 2);
  }, 3400));

  // Beat 2 (t=5.8s): Counter-argument / sprint across stage + second crowd wave
  const b1 = scenario.beats?.[1];
  if (b1) {
    grandComedyTimers.push(setTimeout(() => {
      focusBeat(b1.actor, b1.text, b1.crowd, b1.chase || 'chase-right');
      try {
        tone(scenario.sound || 'chicken');
        if (particles && typeof particles.spawnComedyBursts === 'function') {
          particles.spawnComedyBursts(scenario.particle || 'coin', 540, 440, 22);
        }
      } catch {}
    }, 5800));
  }

  // Beat 3 (t=11.6s): Host/Moderator delivers verdict shaped by live 1/2 vote
  grandComedyTimers.push(setTimeout(() => {
    const win1 = activeComedyVote.left >= activeComedyVote.right;
    const verdictRaw = win1 ? scenario.verdictWin1 : scenario.verdictWin2;
    if (stripEl) stripEl.dataset.lockedVerdict = '1';
    focusBeat(1, verdictRaw || scenario.shout, [
      'Hoan hô Xóm Trade xử quá chuẩn!',
      'Tới giờ quay lại soi nến MT5 rồi!',
      'Phán quyết đi vào lòng đất luôn haha!'
    ], '');
    hall.setMood('celebrate', 5000);
    try {
      tone('gong');
      if (particles && typeof particles.spawnComedyBursts === 'function') {
        particles.spawnComedyBursts('coin', 540, 380, 26);
      }
    } catch {}
  }, 11600));

  comedyTimeout = setTimeout(() => {
    clearGrandComedyState();
  }, durationMs);
  return true;
}

let lastComedyLaunchAt = 0;
let lastComedyKey = '';
function triggerStreetComedy(payloadOrType = null) {
  const isObj = typeof payloadOrType === 'object' && payloadOrType !== null;
  if (isObj && payloadOrType.automatic && state?.config?.autoFeatures?.comedy === false) return;
  const typeName = isObj ? (payloadOrType.scenario || payloadOrType.type) : payloadOrType;
  const nowMs = Date.now();
  const dedupKey = String(typeName || 'random');
  if (isComedyRunning && dedupKey === lastComedyKey && (nowMs - lastComedyLaunchAt) < 400) return;
  lastComedyLaunchAt = nowMs;
  lastComedyKey = dedupKey;
  const useGrandStage = isObj ? payloadOrType.grandStage !== false : true;
  const hideChartMs = isObj ? (Number(payloadOrType.hideChartMs) || 18500) : 18500;

  clearGrandComedyState();

  const scenario = COMEDY_SCENARIOS.find(s => s.type === typeName) ||
    COMEDY_SCENARIOS[Math.floor(Math.random() * COMEDY_SCENARIOS.length)];

  if (useGrandStage && runMergedTheaterComedy(scenario, hideChartMs)) {
    return;
  }

  // Fallback compact street runner track when grandStage:false is requested
  const layer = $('streetComedyLayer');
  const track = $('comedyTrack');
  if (!layer || !track) return;

  isComedyRunning = true;
  hall.setMood('comedy', 6400);
  layer.hidden = false;
  layer.removeAttribute('hidden');
  layer.style.display = 'block';
  track.replaceChildren();

  const banner = $('comedyTopBanner');
  const shoutEl = $('comedyBannerShout');
  const actorBadge = $('comedyActorBadge');
  if (banner && shoutEl) {
    banner.hidden = false;
    banner.removeAttribute('hidden');
    shoutEl.textContent = `"${scenario.shout}"`;
    if (actorBadge) actorBadge.textContent = `${scenario.chaserEmoji} ${scenario.chaserName} vs ${scenario.runnerEmoji} ${scenario.runnerName}`;
  }

  const runnerGroup = document.createElement('div');
  runnerGroup.className = `comedy-runner-group run-${scenario.direction || 'rtl'}`;

  const isRtl = scenario.direction !== 'ltr';
  const firstEmoji = isRtl ? scenario.chaserEmoji : scenario.runnerEmoji;
  const firstName = isRtl ? scenario.chaserName : scenario.runnerName;
  const firstBubble = isRtl ? scenario.shout : scenario.dialogue;

  const secondEmoji = isRtl ? scenario.runnerEmoji : scenario.chaserEmoji;
  const secondName = isRtl ? scenario.runnerName : scenario.chaserName;
  const secondBubble = isRtl ? scenario.dialogue : scenario.shout;

  runnerGroup.innerHTML = `
    <div class="runner-unit ${scenario.type.includes('wife') ? 'wife-unit' : ''}">
      <div class="comedy-speech-bubble shout">${firstBubble}</div>
      <div class="runner-sprite extra-large">${firstEmoji}</div>
      <div class="runner-name-tag">${firstName}</div>
    </div>
    <div class="runner-unit ${scenario.type.includes('chicken') ? 'chicken-unit' : ''}">
      <div class="comedy-speech-bubble">${secondBubble}</div>
      <div class="runner-sprite extra-large">${secondEmoji}</div>
      <div class="runner-name-tag">${secondName}</div>
    </div>
  `;

  track.appendChild(runnerGroup);

  try {
    tone(scenario.sound || 'slapstick_run');
    setTimeout(() => { try { tone(scenario.sound || 'chicken'); } catch {} }, 1200);
  } catch {}

  try {
    if (particles && typeof particles.spawnComedyBursts === 'function') {
      particles.spawnComedyBursts(scenario.particle, 540, 1380, 24);
      setTimeout(() => {
        try { particles.spawnComedyBursts(scenario.particle, isRtl ? 380 : 700, 1350, 18); } catch {}
      }, 1400);
    }
  } catch {}

  try {
    if (voiceEngine && typeof voiceEngine.speakComedyDialogue === 'function') {
      voiceEngine.speakComedyDialogue(scenario.shout, { voiceMode: 'female' });
    }
  } catch (err) {
    console.warn('Voice comedy error:', err);
  }

  comedyTimeout = setTimeout(() => {
    clearGrandComedyState();
  }, 6400);
}

let legendPopupTimeout = null;
function triggerLegendProclamation(legendData = null) {
  const popup = $('legendQuotePopup');
  if (!popup) return;

  if (legendPopupTimeout) {
    clearTimeout(legendPopupTimeout);
    legendPopupTimeout = null;
  }

  const legend = (legendData && legendData.author) ? legendData :
    TRADER_LEGENDS[Math.floor(Math.random() * TRADER_LEGENDS.length)];

  $('legendAuthorTitle').textContent = `${legend.badge || '💎'} ${(legend.author || '').toUpperCase()}`;
  $('legendAuthorRole').textContent = legend.title || 'Huyền Thoại Giao Dịch';
  $('legendQuoteContent').textContent = `"${legend.quote}"`;

  popup.hidden = false;
  popup.removeAttribute('hidden');
  popup.style.display = 'block';
  popup.classList.add('active');

  // Solemn grand temple gong tone for deadpan gravity
  try { tone('gong'); } catch {}

  // Speak with solemn official deadpan voice
  try {
    if (voiceEngine && typeof voiceEngine.speakTraderLegend === 'function') {
      voiceEngine.speakTraderLegend(legend);
    }
  } catch (err) {
    console.warn('Voice legend error:', err);
  }

  legendPopupTimeout = setTimeout(() => {
    popup.classList.remove('active');
    setTimeout(() => {
      popup.hidden = true;
      popup.style.display = 'none';
    }, 700);
  }, 9000);
}

let butVisitTimeout = null;
function triggerButVisit(data = null) {
  const layer = $('butVisitLayer');
  const track = $('butRunnerTrack');
  if (!layer || !track) return;

  if (butVisitTimeout) {
    clearTimeout(butVisitTimeout);
    butVisitTimeout = null;
  }

  const line = (data && data.text)
    ? { text: data.text, speechText: data.speechText || data.text, contact: data.contact || BUT_CONTACT_DISPLAY }
    : pickButAppearance();

  if ($('butSpeechText')) $('butSpeechText').textContent = `"${line.text}"`;
  const pillEl = $('butPhonePill');
  if (pillEl) {
    pillEl.textContent = '📌 Liên hệ hoàn phí: ';
    const strong = document.createElement('strong');
    strong.textContent = line.contact || BUT_CONTACT_DISPLAY;
    pillEl.append(strong);
  }

  layer.hidden = false;
  layer.removeAttribute('hidden');
  layer.style.display = 'block';
  track.classList.remove('patrolling');
  void track.offsetWidth;
  track.classList.add('patrolling');
  hall.setMood('celebrate', 9600);

  try { tone('bell'); } catch {}
  try {
    if (particles && typeof particles.spawnComedyBursts === 'function') {
      particles.spawnComedyBursts('🪙', 540, 1280, 22);
    }
  } catch {}
  try {
    if (voiceEngine && typeof voiceEngine.speakBut === 'function') {
      voiceEngine.speakBut(line.speechText || line.text);
    }
  } catch {}

  butVisitTimeout = setTimeout(() => {
    track.classList.remove('patrolling');
    layer.hidden = true;
    layer.style.display = '';
    butVisitTimeout = null;
  }, 9800);
}

window.triggerButVisit = triggerButVisit;

window.triggerStreetComedy = triggerStreetComedy;
window.triggerLegendProclamation = triggerLegendProclamation;

// Brief encouragement between the larger legend popups.  These are clearly
// labelled as lessons "in the spirit of" each trader, not invented quotes.
const LEGEND_WHISPERS = [
  { author: 'Jesse Livermore', text: 'Kiên nhẫn chờ cơ hội rõ ràng. Đừng tranh cãi với bảng giá.' },
  { author: 'Paul Tudor Jones', text: 'Bảo vệ vốn trước. Lợi nhuận là phần thưởng của kỷ luật.' },
  { author: 'Mark Douglas', text: 'Đây là trò chơi xác suất. Một lệnh không quyết định cả hành trình.' },
  { author: 'Ed Seykota', text: 'Xu hướng là người bạn, nhưng quản trị rủi ro mới là dây an toàn.' },
  { author: 'Warren Buffett', text: 'Đừng để một quyết định vội vàng làm tổn thương số vốn đã gây dựng.' },
  { author: 'Xóm Trade', text: 'Bình tĩnh quan sát, vào lệnh có kế hoạch, và để tài khoản sống sót qua mọi phiên.' }
];
let legendWhisperIndex = 0;
function shareLegendWhisper() {
  if (document.hidden || state?.config?.autoFeatures?.legend === false) return;
  const item = LEGEND_WHISPERS[legendWhisperIndex++ % LEGEND_WHISPERS.length];
  addTickerItem(`💬 ${item.author}: ${item.text}`);
  try {
    voiceEngine?.speakTraderLegend?.({ voiceText: `Lời nhắc theo tinh thần ${item.author}. ${item.text}` });
  } catch (error) {
    console.warn('Legend whisper voice error:', error);
  }
}
setTimeout(shareLegendWhisper, 45000);
setInterval(shareLegendWhisper, 105000);

// Automatic grand stage comedy (>10m) is orchestrated server-side via AmbientEngine (checking autoFeatures.comedy).
setInterval(() => {
  if (!document.hidden && state?.config?.autoFeatures?.legend !== false) {
    triggerLegendProclamation();
  }
}, 130000 + Math.floor(Math.random() * 30000));

let activeWalkerJobId = null;
function checkWalkerVariant(job) {
  if (!job || job.id === activeWalkerJobId) return;
  activeWalkerJobId = job.id;
  let hash = 0;
  const str = String(job.userId || job.nickname || job.id || '');
  for (let i = 0; i < str.length; i++) hash = ((hash << 5) - hash) + str.charCodeAt(i) | 0;
  const variant = Math.abs(hash) % 12;
  $('sprites').replaceChildren();
  sprites.length = 0;
  for (let i = 0; i < 8; i++) {
    const frame = createPose(i, 330, variant);
    if (i === 0 || i === 3) frame.classList.add('active');
    $('sprites').append(frame);
    sprites.push(frame);
  }
}

// ============================================================================
// Animation Loop (30-60 FPS)
// ============================================================================
function frame(now) {
  requestAnimationFrame(frame);
  // Scenes are sampled from wall-clock time, so drawing every display frame is
  // smooth at 60 Hz and stays correct if the browser drops to 30.
  lastFrame = now;
  if (!state) return;

  // Gift notice
  $('giftNotice').hidden = !state.notice || !!state.notice.jobId || Date.now() - state.notice.time > 4500;

  const job = state.current, activity = state.interactions?.current;
  const blocked = !!job && (job.action === 'fortune' || job.action === 'grand' || Date.now() - job.startedAt < (job.ritualStartDelay || 0));
  // A join is not announced here: the viewer first sees their own character walk in.
  $('interactionBubble').hidden = !activity || activity.kind === 'join' || blocked || Date.now() >= activity.startedAt + activity.duration;

  if (!job) return;

  const t = Math.max(0, Date.now() - job.startedAt), scene = sampleRitual(job, t);
  $('donationThanks').hidden = !scene.thanking;
  document.body.classList.toggle('thanking-donor', scene.thanking);
  if (scene.thanking) {
    $('walker').hidden = true;
    for (const key of ['fortune', 'lantern', 'ceremony']) $(key).hidden = true;
    document.body.classList.remove('reading-fortune');
    ritualStage(null);
    hall.animate(null);
    return;
  }

  checkWalkerVariant(job);
  $('walker').hidden = false;
  if (!milestones.has('start')) {
    milestones.add('start');
    if (scene.ritualTime < 1500) {
      if (isPrimary()) tone();
      if (job.action === 'incense') particles.spawnIncenseBurst(540, 790);
      if (job.action === 'grand') particles.spawnGrandCeremonyRain();
    }
  }

  narration.sample(job, t, ctx?.state === 'running');
  sprites.forEach((img, i) => img.classList.toggle('active', i === scene.pose));
  $('walker').style.top = `${scene.y + (scene.walking ? Math.sin(t / 400 * Math.PI) * 2.5 : 0)}px`;
  $('walker').style.opacity = scene.opacity;
  $('walker').style.transform = `translateX(-50%) scale(${scene.scale})`;

  if (lastPhase !== scene.phase) {
    lastPhase = scene.phase;
    $('action').textContent = scene.phase + (job.kind === 'gift' ? ` · ${job.giftName} ×${job.quantity}` : '') + (job.simulated ? ' · Thử' : '');
  }

  $('halo').style.opacity = scene.grand ? String(.6 + Math.sin(t / 350) * .3) : '.4';
  $('fortune').hidden = !scene.card;
  $('ceremony').hidden = !scene.banner;
  document.body.classList.toggle('reading-fortune', scene.card);
  $('lantern').hidden = !scene.lantern;
  $('lantern').style.top = `${1250 - scene.lanternRise * 800}px`;
  $('lantern').style.opacity = 1 - Math.max(0, scene.lanternRise - .8) * 5;

  ritualStage(scene);
  hall.animate(scene.groupTime);

  if (scene.groupTime !== null && !milestones.has('group')) {
    milestones.add('group');
    tone();
    particles.spawnBellWave(540, 750, 4);
  }
  if (scene.bell) {
    for (const [index, at] of [2400, 4200, 6000].entries()) {
      if (scene.ritualTime >= at && !milestones.has('bell-' + index)) {
        milestones.add('bell-' + index);
        tone();
        particles.spawnBellWave(540, 850, 3);
      }
    }
  }
  if (scene.lotusOpen > .5 && job.action === 'lotus' && !milestones.has('lotus')) {
    milestones.add('lotus');
    particles.spawnIncenseBurst(540, 880);
  }
  if (t >= job.duration && isPrimary() && sentComplete !== job.id) {
    sentComplete = job.id;
    send('complete', { id: job.id });
  }
}
requestAnimationFrame(frame);

// ============================================================================
// WebSocket Connection & Realtime Event Synchronization
// ============================================================================
async function connect() {
  const wsUrl = await resolveWsUrl(`/ws?role=${preview ? 'preview' : 'overlay'}`);
  ws = new WebSocket(wsUrl);

  ws.onmessage = async e => {
    try {
      const msg = JSON.parse(e.data);

      if (msg.type === 'hello') {
        self = msg.data.id;
        // Register immediately.  OBS may take several seconds to decode
        // sprites/chart assets; the server must not drop host commands during
        // that visual warm-up.
        if (!preview) send('ready');
        try {
          await ready;
          // Do not synthesize a fake user gesture here. updateMusic() tries
          // normal autoplay and reveals the unlock button only when needed.
          if (isPrimary()) updateMusic();
          $('connection').hidden = true;
        } catch {
          $('connection').hidden = false;
          $('connection').textContent = 'Thiếu ảnh cảnh/nhân vật. Chưa nhận lượt. Kiểm tra public/assets rồi tải lại.';
        }
      }

      if (msg.type === 'state') render(msg.data);
      if (msg.type === 'tea_order') teaStall.order(msg.data);

      // Visual commands use an event ID and can be recovered by HTTP after a
      // reconnect.  Handle them once here, then skip the legacy branches.
      if (replayableOverlayEvents.has(msg.type)) {
        dispatchRealtimeEvent(msg);
        return;
      }

      if (msg.type === 'effect') {
        tone(msg.data.kind);
        particles.spawnBellWave();
      }

      // Viral V2 Realtime Broadcast Events
      if (msg.type === 'tug_state_broadcast') {
        renderTugState(msg.data);
      }

      if (msg.type === 'tug_result_broadcast') {
        handleTugResult(msg.data);
      }

      if (msg.type === 'wheel_result_broadcast') {
        spinWheel(msg.data);
      }

      if (msg.type === 'siren_alert_broadcast') {
        triggerSiren(msg.data);
      }

      if (msg.type === 'siren_resolved_broadcast') {
        resolveSiren(msg.data);
      }

      if (msg.type === 'breaking_news_broadcast') {
        showBreakingNews(msg.data);
      }

      if (msg.type === 'thousand_likes_broadcast') {
        handleThousandLikesCelebration(msg.data);
      }

      if (msg.type === 'new_follower_broadcast') {
        handleNewFollowerCelebration(msg.data);
      }

      if (msg.type === 'street_comedy_broadcast') {
        triggerStreetComedy(msg.data);
      }

      if (msg.type === 'comedy_vote_broadcast') {
        applyComedyVote(msg.data?.side, msg.data?.nickname);
      }

      if (msg.type === 'trader_legend_broadcast') {
        triggerLegendProclamation(msg.data?.legend || msg.data);
      }

      if (msg.type === 'trader_walk_in') {
        triggerTraderWalkIn(msg.data);
      }

      if (msg.type === 'but_visit_broadcast') {
        triggerButVisit(msg.data);
      }

      if (msg.type === 'voice_speak') {
        const d = msg.data || {};
        if (d.category === 'welcome' || d.category === 'join') {
          voiceEngine.speakWelcome(d.nickname || d.text, true);
        } else if (d.category === 'follow') {
          voiceEngine.speakFollow(d.nickname || d.text, true);
        } else if (d.category === 'gift') {
          voiceEngine.speakGift(d.nickname, d.giftName || 'Hoa Hồng', d.count || 1, d.coins || 0);
        } else if (d.category === 'dog') {
          voiceEngine.speakDog(d.quote || d.text);
        } else if (d.category === 'fortune') {
          voiceEngine.speakFortune(d.text);
        } else {
          voiceEngine.speak(d.text, d.options || {});
        }
      }

      if (msg.type === 'viral_state') {
        viralState = msg.data;
        if (viralState?.tug) renderTugState(viralState.tug);
        if (viralState?.news?.ticker) renderTickerItems(viralState.news.ticker);
      }

      if (msg.type === 'engagement_state') {
        renderEngagementState(msg.data);
      }

      if (msg.type === 'candle_duel_result') {
        handleCandleDuelResult(msg.data);
      }

      if (msg.type === 'music_skip' && isPrimary()) {
        musicPlayer.skip();
      }

      if (msg.type === 'music_order_notice') {
        showMusicOrderNotice(msg.data);
      }

      if (msg.type === 'market_pulse_broadcast') {
        handleMarketPulse(msg.data);
      }

      if (msg.type === 'heart_milestone_broadcast') {
        handleHeartMilestone(msg.data);
      }
    } catch (err) {
      console.warn('WS message parse error:', err);
    }
  };

  ws.onclose = () => {
    wasPrimary = false;
    narration.stop();
    const vst = voiceEngine.getState?.();
    if (vst?.isSpeaking || (vst?.queueLength || 0) > 0) {
      voiceEngine.stop();
    }
    musicPlayer.pause();
    if (director.playing) { stopDirectorPlayback(); musicFocusActive = false; }
    $('walker').hidden = true;
    $('donationThanks').hidden = true;
    $('interactionBubble').hidden = true;
    document.body.classList.remove('reading-fortune', 'thanking-donor');
    lastJob = undefined;
    $('connection').hidden = false;
    $('connection').textContent = 'Mất kết nối tool · Đang thử lại';
    setTimeout(connect, 700);
  };

  ws.onerror = () => {
    // onclose performs the reconnect; declaring the handler avoids an
    // uncaught Browser Source error from interrupting the display loop.
  };
}
connect();
recoverOverlayEvents();
scheduleOverlayRecovery();

// ============================================================================
// Giáo Sư Cún Chibi: Luân chuyển lời thoại giảng bài & châm biếm PTKT
// ============================================================================
const profDogQuotes = [
  'GS. Cún: Jesse Livermore dạy: Tiền kiếm được là nhờ kiên nhẫn ngồi yên chờ đợi, chứ không phải cào phím mỗi phút! 🧘‍♂️',
  'GS. Cún: CZ Binance dặn: If you cannot hold, you will not be rich! Không gồng được thì đừng mơ làm đại gia! 💎',
  'GS. Cún: Jesse Livermore bảo: Đừng bao giờ cãi nhau với bảng nến! Thị trường không bao giờ sai, chỉ có trò là sai! 📉',
  'GS. Cún: CZ dặn con số 4 thần thánh: Bỏ ngoài tai mọi FUD và tiếng ồn, tập trung soi chart và bảo vệ tài khoản! 4️⃣',
  'GS. Cún: George Soros dạy: Đúng hay sai không quan trọng, quan trọng là lúc đúng ăn bao nhiêu pip, lúc sai mất bao nhiêu! 🎯',
  'GS. Cún: Paul Tudor Jones bảo: Losers average losers! Gồng lỗ là dở rồi, lại còn nhồi thêm lệnh là chuẩn bị ra đảo! 🏝️',
  'GS. Cún: Warren Buffett dạy: Nguyên tắc 1 là không để cháy tài khoản, nguyên tắc 2 là xem lại nguyên tắc 1! 📜',
  'GS. Cún: Satoshi Nakamoto nhắn: Nếu anh em không hiểu hoặc không tin, tôi không có thời gian để giải thích đâu! ⚡',
  'GS. Cún: Mark Minervini dạy: Thà cắt lỗ nhỏ như muỗi cắn mười pip, còn hơn để cá mập cắn đứt cả tài khoản! 🛡️',
  'GS. Cún: Jesse Livermore dạy: Kẻ thù lớn nhất của trader nằm ở trong chính bản thân họ: lòng tham và nỗi sợ hãi! 🪞',
  'GS. Cún: Thầy bảo nến búa rút chân, trò lại tưởng búa đập vỡ tài khoản! 🔨',
  'GS. Cún: Sóng Elliot đếm 1-2-3-4-5, đếm xong tiền trong ví thấy về số 0! 🌊',
  'GS. Cún: Phân kỳ RSI ba đoạn rõ mồn một, mà trò vẫn cố cãi thầy nhồi lệnh! 📉',
  'GS. Cún: Cản MA200 cứng như bàn thạch, đâm đầu vào chỉ có mẻ nón lá thôi! 📐',
  'GS. Cún: Vừa thấy nến xanh tưởng Bull Run, ai ngờ trúng bẫy Bull Trap của cá mập! 🐂🪤',
  'GS. Cún: Bẫy Bear Trap kinh điển: dụ anh em bán tháo rồi phi tên lửa thẳng lên mây! 🐻🪤',
  'GS. Cún: Cắt lỗ ngay đáy chuẩn sách giáo khoa, vừa buông tay là nến dựng cột! ✂️',
  'GS. Cún: Chốt non 0.5 pip ăn bát mì tôm, nhìn nến chạy tiếp 100 pip mà rớt nước mắt! 🍜',
  'GS. Cún: Gồng lỗ bất tử - bí kíp chân truyền từ đời cụ tổ truyền lại cho trò à? 🛡️',
  'GS. Cún: Thước kẻ của thầy đo sóng chuẩn từng pip, chỉ có trò là đo nhầm lòng tham! 📏',
  'GS. Cún: Mô hình Vai - Đầu - Vai, hay là mô hình bay màu cả gia tài? 👨‍🏫',
  'GS. Cún: Fibonacci thoái lui 61.8%, nhưng ví tiền của trò thoái lui 99%! 🌀',
  'GS. Cún: Nến Doji bia mộ dựng ngay đỉnh, không chạy thì đợi ai cứu hả các ông? 🪦',
  'GS. Cún: Quản lý vốn là gì? Là đừng để thầy phải đi mua mì tôm cứu trợ anh em! 🍜',
  'GS. Cún: Kháng cự sinh ra để phá, nhưng tài khoản sinh ra không phải để cháy! ⚠️',
  'GS. Cún: Trò bảo phân tích đa khung thời gian: 1 phút cháy, 5 phút khóc, 1 giờ ra đê! 🕒',
  'GS. Cún: Nến Marubozu đặc ruột thế kia mà dám nhảy vào chặn đầu xe lửa! 🚂',
  'GS. Cún: MACD cắt xuống từ đỉnh Everest rồi, buông tay đi cho nhẹ đầu anh em ơi! ✂️',
  'GS. Cún: Bắt dao rơi đứt tay, bắt nến rơi thì đứt luôn cả sợi dây mạng! 🗡️',
  'GS. Cún: Thầy dạy "xu hướng là bạn", trò lại coi cá mập là người yêu cũ! 🦈',
  'GS. Cún: Đặt Stop-loss 10 pip thì sợ dính, gồng lỗ 300 pip thì can đảm phi thường! 🦁',
  'GS. Cún: Bollinger Band thắt cổ chai, sắp có bão tố cấp 15 quét sạch hai đầu! 🌪️',
  'GS. Cún: Ông nào nhồi lệnh Martingale đấy? Ra góc phòng úp mặt vào tường kiểm điểm mau! 🙇',
  'GS. Cún: Mây Ichimoku dày đặc sương mù, tâm trò cũng mịt mờ như tương lai lệnh Buy! ☁️',
  'GS. Cún: Học trò ruột của thầy là phải nhớ: Thà chốt non còn hơn lau nước mắt! 🚀',
  'GS. Cún: Cây Pinbar dài ngoằng như gậy Như Ý, quét râu xong đi về nơi xa lắm! 🪄',
  'GS. Cún: Giao dịch không kỷ luật thì thần may mắn cũng phải lắc đầu ngao ngán! ⚠️',
  'GS. Cún: Vừa mở mắt thấy Gap nhảy 50 pip, tim đập nhanh hơn nhịp sóng Elliot! 💓',
  'GS. Cún: Trò bảo "Lần này sẽ khác", đúng rồi, lần này cháy nhanh gấp đôi lần trước! 💸',
  'GS. Cún: Nến rút chân thần thánh! May quá cá mập vừa nhả cho một nhịp hồi! 🚀'
];
// ============================================================================
// 7. Engagement Systems (FOMO Bar, Candle Duel 3m, Price-Aware Crowd & Spotlight)
// ============================================================================
let engagementSnapshot = null;
let engagementSyncAt = Date.now();
let hofToastTimer = null;
let lastDuelUrgentBeepRound = '';

function syncSpotlightFocus() {
  const allowFocus = state?.config?.autoFeatures?.spotlightFocus !== false;
  const hofOpen = !$('hallOfFameToast')?.hidden;
  const theaterOpen = !$('comedyTheaterStage')?.hidden;
  const sirenOpen = !$('sirenOverlay')?.hidden;
  const wheelOpen = !$('wheelContainer')?.hidden;
  document.body.classList.toggle('spotlight-focus', Boolean(allowFocus && (hofOpen || theaterOpen || sirenOpen || wheelOpen)));
}

function formatMmSs(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function renderEngagementState(data) {
  if (!data) return;
  engagementSnapshot = data;
  engagementSyncAt = Date.now();

  if (data.userBadges) {
    hall.applyEngagementBadges?.(data.userBadges);
  }
  updateEngagementCountdowns();
}

function updateEngagementCountdowns() {
  syncSpotlightFocus();
  if (!engagementSnapshot) return;
  const elapsedSec = Math.floor((Date.now() - engagementSyncAt) / 1000);
  const duel = engagementSnapshot.duel;
  if (duel) {
    const leftSec = Math.max(0, (duel.timeLeftSec ?? 0) - elapsedSec);
    const liveSpot = mt5Chart?.data?.bid || duel.currentPrice || duel.openPrice;
    const diff = Number((liveSpot - duel.openPrice).toFixed(2));
    const signStr = diff > 0 ? `+${diff.toFixed(2)}` : diff.toFixed(2);
    const votesEl = $('fomoDuelVotes');
    const refEl = $('fomoDuelRef');
    const timerEl = $('fomoDuelTimer');
    const chipEl = $('fomoDuelChip');
    if (votesEl) votesEl.textContent = `🟢${duel.greenCount || 0} vs 🔴${duel.redCount || 0}`;
    if (refEl) refEl.textContent = `Mốc $${Number(duel.openPrice).toFixed(2)} (${signStr}) · Gõ XANH/ĐỎ`;
    if (timerEl) timerEl.textContent = formatMmSs(leftSec);
    const urgent = leftSec > 0 && leftSec <= 10;
    if (chipEl) chipEl.classList.toggle('is-urgent', urgent);
    if (urgent && lastDuelUrgentBeepRound !== `${duel.roundId}:${leftSec}` && leftSec <= 5) {
      lastDuelUrgentBeepRound = `${duel.roundId}:${leftSec}`;
      try { tone('wood-click'); } catch {}
    }
  }

  const hearts = engagementSnapshot.hearts;
  if (hearts) {
    const left = Math.max(0, Number(hearts.left ?? 100));
    const step = Math.max(1, Number(hearts.step || 100));
    const pct = Math.max(0, Math.min(100, Math.round(((step - left) / step) * 100)));
    const heartText = $('fomoHeartText');
    const heartFill = $('fomoHeartFill');
    if (heartText) heartText.textContent = left > 0 ? `💖 Còn ${left} tim nổ pháo` : '💖 Sắp nổ 100 tim!';
    if (heartFill) heartFill.style.width = `${pct}%`;
  }

  const comEl = $('fomoComedyText');
  if (comEl) {
    if (isComedyRunning) {
      comEl.textContent = '🎭 Sân khấu: Đang diễn!';
    } else if (state?.config?.autoFeatures?.comedy === false) {
      comEl.textContent = '🎭 Sân khấu: Đang tắt';
    } else if (Number.isFinite(engagementSnapshot.nextComedySec)) {
      const comLeft = Math.max(0, engagementSnapshot.nextComedySec - elapsedSec);
      comEl.textContent = comLeft > 0 ? `🎭 Sân khấu: ~${formatMmSs(comLeft)}` : '🎭 Sân khấu: Sắp lên sóng!';
    }
  }
}
setInterval(updateEngagementCountdowns, 1000);

function showHallOfFameToast(header, sub, cards = [], durationMs = 4200) {
  const toast = $('hallOfFameToast');
  const hEl = $('hofHeader');
  const sEl = $('hofSub');
  const cEl = $('hofCards');
  if (!toast || !cEl) return;

  if (hofToastTimer) clearTimeout(hofToastTimer);
  if (hEl) hEl.textContent = header;
  if (sEl) sEl.textContent = sub;
  cEl.replaceChildren();
  cards.forEach(item => {
    const card = document.createElement('div');
    card.className = `hof-card${item.funny ? ' funny' : ''}`;
    const b = document.createElement('span');
    b.className = 'hof-card-badge';
    b.textContent = item.badge || '🏆';
    const n = document.createElement('strong');
    n.className = 'hof-card-name';
    n.textContent = item.name || 'Khán giả';
    const note = document.createElement('small');
    note.className = 'hof-card-note';
    note.textContent = item.note || '';
    card.append(b, n, note);
    cEl.appendChild(card);
  });

  toast.hidden = false;
  toast.removeAttribute('hidden');
  syncSpotlightFocus();
  hofToastTimer = setTimeout(() => {
    toast.hidden = true;
    hofToastTimer = null;
    syncSpotlightFocus();
  }, durationMs);
}

function handleCandleDuelResult(res) {
  if (!res) return;
  if (state?.config?.autoFeatures?.candleDuel === false) return;
  const diffStr = `${res.diff >= 0 ? '+' : ''}${Number(res.diff || 0).toFixed(2)}`;
  const outcomeTag = res.outcome === 'green'
    ? `🟢 ĐÓNG XANH ($${diffStr})`
    : res.outcome === 'red'
      ? `🔴 ĐÓNG ĐỎ ($${diffStr})`
      : '⚖️ HÒA VỐN PHÉP MÀU';
  const cards = [];
  if (res.topWinner) {
    cards.push({
      badge: res.topWinner.badge || '👑 Thánh Nến',
      name: res.topWinner.name,
      note: `Chuỗi ${res.topWinner.streak} ván đúng liên tiếp · Nhận hào quang ghế!`
    });
  }
  if (res.funnyLoser) {
    cards.push({
      funny: true,
      badge: res.funnyLoser.badge || '🧯 Thánh Ngược Sóng',
      name: res.funnyLoser.name,
      note: `Đoán ngược ${res.funnyLoser.lossStreak} lần vẫn kiên cường gồng!`
    });
  }
  if (!cards.length) {
    cards.push({ badge: '🕯️ MỞ VÁN MỚI', name: 'Gõ XANH hoặc ĐỎ ngay!', note: 'Đoán đúng 2-3 ván nhận vương miện miễn phí!' });
  }
  showHallOfFameToast(
    `🏆 BẢNG PHONG THẦN KÈO NẾN #${res.roundNumber || 1}`,
    `${outcomeTag} · Mở $${Number(res.openPrice).toFixed(2)} → Đóng $${Number(res.closePrice).toFixed(2)}`,
    cards,
    4500
  );
  try {
    tone(res.outcome === 'red' ? 'wood-click' : 'fanfare');
    particles?.spawnComedyBursts?.('coin', 540, 420, 22);
    hall.setMood?.(res.outcome === 'red' ? 'tense' : 'celebrate', 3800);
    hall.triggerCrowdComedy?.([
      res.outcome === 'green' ? 'Xanh rồi anh em ơi! 🟢' : 'Đỏ rực trời luôn! 🔴',
      res.topWinner ? `Chúc mừng ${res.topWinner.name} đỉnh quá!` : 'Ván sau gỡ mạnh tay nha!',
      res.funnyLoser ? `Chia buồn Thánh Ngược Sóng ${res.funnyLoser.name} haha!` : 'Gõ XANH/ĐỎ ván mới liền!'
    ]);
  } catch {}
}

function handleHeartMilestone(milestone) {
  if (!milestone) return;
  const cards = (milestone.topTappers || []).map((u, idx) => ({
    badge: idx === 0 ? '💖 ĐẠI THẦN THẢ TIM' : idx === 1 ? '💛 TAY TIM BẠC' : '✨ TAY TIM ĐỒNG',
    name: u.name,
    note: `Đóng góp ${Number(u.count || 0).toLocaleString('vi-VN')} tim nhịp vừa qua!`
  }));
  if (!cards.length) {
    cards.push({ badge: '🎉 CẢ XÓM ĐỒNG LÒNG', name: `${milestone.milestone} TIM!`, note: 'Cả phố tung hoa chúc mừng!' });
  }
  showHallOfFameToast(
    `💖 CẢ XÓM CHẠM MỐC ${Number(milestone.milestone).toLocaleString('vi-VN')} TIM!`,
    'Tất cả ghế Hàng Rong đồng loạt ăn mừng · Vận may Xanh Chọc Trời!',
    cards,
    4200
  );
  try {
    tone('fanfare');
    particles?.spawnComedyBursts?.('coin', 540, 520, 32);
    hall.setMood?.('celebrate', 4200);
    hall.triggerCrowdComedy?.([
      'TO THE MOON CẢ XÓM ƠI! 🚀',
      'VỀ BỜ CÙNG NHAU NÀO! 💖',
      `${milestone.milestone} TIM QUÁ ĐỈNH! 🎉`,
      'Bò Gấu hòa thuận phát tài!'
    ]);
    if (state?.config?.voiceEnabled !== false && voiceEngine?.speakComedyDialogue) {
      voiceEngine.speakComedyDialogue(`Tuyệt vời! Cả Xóm Trade vừa chạm mốc ${milestone.milestone} tim cùng nhau, chúc toàn thể anh em xanh mướt về bờ!`, { voiceMode: 'female' });
    }
  } catch {}
}

function handleMarketPulse(pulse) {
  if (!pulse || state?.config?.autoFeatures?.marketPulse === false) return;
  const speech = $('tvChibiDogSpeech');
  if (speech) speech.textContent = `GS. Cún: ${pulse.speech}`;
  if (pulse.headline) addTickerItem(pulse.headline);
  try {
    hall.setMood?.(pulse.mood || 'social', 4500);
    if (pulse.crowdLines?.length) hall.triggerCrowdComedy?.(pulse.crowdLines);
    tone(pulse.kind === 'drop-down' ? 'broken-glass' : pulse.kind === 'spike-up' ? 'coin' : 'wood-click');
    if (pulse.kind === 'spike-up') particles?.spawnComedyBursts?.('coin', 540, 460, 16);
    if (state?.config?.voiceEnabled !== false && voiceEngine?.speakDog) {
      voiceEngine.speakDog(pulse.speech);
    }
  } catch {}
}

setTimeout(() => {
  fetch('/api/engagement/state', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => { if (d?.ok) renderEngagementState(d); })
    .catch(() => {});
}, 900);

let profQuoteIndex = 0;
function advanceProfDogQuote() {
  const speech = document.getElementById('tvChibiDogSpeech');
  if (speech) {
    profQuoteIndex = (profQuoteIndex + 1) % profDogQuotes.length;
    const liveBid = mt5Chart?.data?.bid || engagementSnapshot?.duel?.currentPrice;
    if (profQuoteIndex % 3 === 0 && Number.isFinite(liveBid)) {
      const duel = engagementSnapshot?.duel;
      const openStr = duel ? ` (Mốc kèo M3: $${Number(duel.openPrice).toFixed(2)})` : '';
      speech.textContent = `GS. Cún: Vàng đang ở $${Number(liveBid).toFixed(2)}${openStr} — anh em gõ XANH hoặc ĐỎ bắt nến nào!`;
    } else {
      speech.textContent = profDogQuotes[profQuoteIndex];
    }
  }
}
setInterval(advanceProfDogQuote, 4500);

// Allow clicking on Professor Dog to immediately advance quote with click sound
const dogEl = document.getElementById('tvChibiDog');
if (dogEl) {
  dogEl.style.cursor = 'pointer';
  dogEl.title = 'Bấm vào Giáo Sư Cún để nghe lời phán tiếp theo!';
  dogEl.onclick = () => {
    advanceProfDogQuote();
    tone('wood-click');
    if (state?.config?.voiceEnabled !== false) {
      voiceEngine.speakDog(profDogQuotes[profQuoteIndex]);
    }
  };
}
