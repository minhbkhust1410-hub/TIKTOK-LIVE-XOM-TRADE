import { ART, createPose } from './temple-art.js?v=hang-rong-v3.3';
import { bowPose } from './rituals.js';
import { HALL_LAYOUT } from './experience.js?v=hang-rong-v5.13';

function hashId(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h) + str.charCodeAt(i) | 0;
  return Math.abs(h);
}

// Keep only 3-4 cozy base traders seated initially; remaining seats fill strictly from real TikTok LIVE visitors.
export const BASE_AMBIENT_SEATS = Object.freeze([22, 26, 12, 19]);
const AMBIENT_BASE_TRADERS = Object.freeze([
  'Ẩn Sĩ Trader', 'Gà Cầu Nến', 'Bò Tịnh Tâm', 'Bác Ba Phi'
]);

/**
 * Fill remaining vacant chairs with at most 4 base companion traders when real viewers < 4.
 * Once 4+ real TikTok LIVE visitors/contributors are seated, every occupied chair is 100% real.
 */
export function buildHallSeatAssignments(leaders = [], seatCount = HALL_LAYOUT.length) {
  const assignments = Array.from({ length: seatCount }, (_, index) => leaders[index] || null);
  const realCount = assignments.filter(Boolean).length;
  let neededAmbient = Math.max(0, BASE_AMBIENT_SEATS.length - realCount);
  for (let i = 0; i < BASE_AMBIENT_SEATS.length && neededAmbient > 0; i++) {
    const seatIdx = BASE_AMBIENT_SEATS[i];
    if (seatIdx >= 0 && seatIdx < seatCount && !assignments[seatIdx]) {
      assignments[seatIdx] = {
        id: `ambient-base-${seatIdx}`,
        name: AMBIENT_BASE_TRADERS[i],
        coins: 0,
        rank: seatIdx + 1,
        isAmbient: true
      };
      neededAmbient--;
    }
  }
  return assignments;
}

const CROWD_LINES = [
  'Long nhẹ tay thôi!', 'Gấu kia run rồi kìa!', 'Nến này thơm quá!',
  'Ai cắt lỗ chưa?', 'Đừng FOMO nha!', 'Cho xin một kèo xanh!',
  'Ông đừng nhồi nữa!', 'Tôi chờ về bờ!', 'Chốt non là có thật!',
  'Bò húc nữa đi!', 'Cá mập đang nhìn kìa!', 'Trà đá chờ tin nóng!',
  'Tâm phải tịnh, SL phải có!', 'Khấn nến xanh vừa thôi!',
  'Bò Gấu cùng bình an nhé!'
];

// Keep featured meme traders pinned to prominent visible crowd seats, with
// Hacker and the Praying Chickens in Row 3, the nearest guest row just behind
// the donor seats.
const SPIRITUAL_VARIANT_BY_SEAT = {
  12: 16, // calm zen praying bull ("Bò Tịnh Tâm") - row 2 left inner
  13: 14, // seated bull monk - row 2 right inner
  19: 13, // praying bull trader - row 2 right outer
  22: 12, // hacker / anonymous meditation trader - row 3 left, next to the aisle
  26: 15, // left praying chicken - row 3 left outer
  27: 15  // right praying chicken - row 3 right outer
};
const specialVariantClass = variant => variant === 12
  ? ' masked-monk-trader'
  : variant === 13
    ? ' bull-prayer-trader'
    : variant === 14
      ? ' bull-monk-trader'
      : variant === 15
        ? ' prayer-chicken-trader'
        : variant === 16
          ? ' zen-bull-trader'
    : '';

// Tên luôn hiện đủ, không cắt "...": co chữ dần cho vừa bảng tên; tên quá dài
// thì xuống 2 dòng chữ nhỏ.
const fitName = el => requestAnimationFrame(() => {
  el.classList.remove('two-line');
  const base = el.closest('.front-row') ? 15 : 13.5;
  let size = base;
  el.style.fontSize = `${size}px`;
  while (el.scrollWidth > el.clientWidth + .5 && size > 10.5) {
    size -= .5;
    el.style.fontSize = `${size}px`;
  }
  if (el.scrollWidth > el.clientWidth + .5) {
    el.classList.add('two-line');
    el.style.fontSize = '11px';
  }
});

export function createHall(parent, options = {}) {
  let signature = '', collective = false, pending = null, moodTimer = null;
  let isInitialBoot = true;
  let ambientScene = 0;

  // Create 28 stable physical seat slots once so the DOM never jitters or flashes
  const slots = HALL_LAYOUT.map((layout, index) => {
    const element = document.createElement('div');
    element.className = 'hall-person empty';
    element.setAttribute('role', 'listitem');
    element.dataset.rank = index + 1;
    element.dataset.row = layout.row;
    // Outer seats open their chat bubble inward so it stays on screen.
    if (layout.column >= 2) element.dataset.edge = layout.side;
    Object.assign(element.style, {
      left: `${layout.x}px`,
      top: `${layout.y}px`,
      // Nearer rows paint over farther ones; the donor row (0) is the foreground.
      zIndex: String(10 + (layout.row === 0 ? 10 : layout.row * 2) + (SPIRITUAL_VARIANT_BY_SEAT[index] != null ? 1 : 0)),
      transform: `translateX(-50%) scale(${layout.scale})`,
      '--seat-index': String(index),
      '--seat-row': String(layout.row)
    });
    // Name badge and chat bubble are zoomed back by 1/scale so text stays crisp.
    element.style.setProperty('--seat-scale', String(layout.scale));
    element.style.setProperty('--seat-delay', `${-((index * 0.73) % 6).toFixed(2)}s`);

    element.innerHTML = `
      <span class="seat-pad"></span>
      <div class="seat-occupant"></div>
      <span class="trader-focus" aria-hidden="true"></span>
      <div class="seat-badge">
        <b class="seat-rank">•</b>
        <span class="seat-avatar"></span>
        <strong class="seat-name"></strong>
      </div>
      <span class="trader-speech" aria-hidden="true"></span>
      <span class="trader-gesture" aria-hidden="true"></span>
      <span class="trader-face" aria-hidden="true"></span>
      <span class="trader-prop" aria-hidden="true"></span>
      <small class="seat-vacant" hidden></small>
    `;
    parent.append(element);

    return {
      element,
      occupantEl: element.querySelector('.seat-occupant'),
      badgeEl: element.querySelector('.seat-badge'),
      vacantEl: element.querySelector('.seat-vacant'),
      rankEl: element.querySelector('.seat-rank'),
      nameEl: element.querySelector('.seat-name'),
      avatarEl: element.querySelector('.seat-avatar'),
      speechEl: element.querySelector('.trader-speech'),
      gestureEl: element.querySelector('.trader-gesture'),
      currentUserId: null,
      currentUserData: null,
      variant: null,
      frames: [],
      pose: 3,
      row: layout.row
    };
  });

  // A room full of people should feel like small groups are talking, teasing and
  // reacting differently—not like one synchronized row of sprites.
  const personalityClasses = index => {
    const group = Math.floor(index / 4) + 1;
    const roles = [' chatter', ' hype', ' watcher', ' rival'];
    return ` group-${group}${roles[index % roles.length]}`;
  };

  const stageCrowdTalk = () => {
    // Only occupied seats react so empty waiting chairs never show floating bubbles.
    slots.forEach(slot => {
      slot.element.classList.remove(
        'talking', 'gesturing', 'gesture-spot', 'rise-spot',
        'action-point', 'action-fomo', 'action-cheer', 'action-tense'
      );
      slot.speechEl.textContent = '';
      slot.gestureEl.textContent = '';
    });
    const occupied = slots.filter(slot => slot.currentUserId != null);
    if (!occupied.length) return;
    const picks = [...occupied].sort(() => Math.random() - .5).slice(0, Math.min(4, occupied.length));
    const actions = [
      { cls: 'action-point gesture-spot', icon: '☝️', bubble: true },
      { cls: 'action-fomo rise-spot', icon: '🙋', bubble: true },
      { cls: 'action-cheer gesture-spot', icon: '🙌', bubble: false },
      { cls: 'action-tense gesture-spot', icon: '🤏', bubble: false }
    ];
    picks.forEach((slot, order) => {
      const i = Number(slot.element.dataset.rank || 1) + order + Math.floor(Date.now() / 4200);
      const action = actions[order];
      if (action.bubble) {
        slot.speechEl.textContent = CROWD_LINES[i % CROWD_LINES.length];
        slot.element.classList.add('talking');
      }
      slot.gestureEl.textContent = action.icon;
      slot.element.classList.add('gesturing', ...action.cls.split(' '));
    });
  };

  // Sequential entrance queue: ensure dynamically arriving people enter one by one
  const entranceQueue = [];
  let isProcessingQueue = false;

  function processQueue() {
    if (!entranceQueue.length) {
      isProcessingQueue = false;
      return;
    }
    isProcessingQueue = true;
    const task = entranceQueue.shift();
    try { task(); } catch {}
    // A brief stagger reads as people settling in without a 10-second parade.
    setTimeout(processQueue, 90);
  }

  function queueEntrance(task) {
    entranceQueue.push(task);
    if (!isProcessingQueue) {
      processQueue();
    }
  }

  // ── Newcomer welcome ────────────────────────────────────────────────────
  // 1. The newcomer's own character walks in from the camera side of the
  //    street, up the aisle towards the chart and into their seat (the crowd
  //    is drawn from behind, facing the chart); no name is shown yet.
  // 2. The village head (Trưởng thôn) calls out on the loudspeaker.
  // 3. Once seated, the name badge appears, the seat glows, the newcomer
  //    waves, neighbours greet them by name and a female voice welcomes them.
  const welcomedIds = new Set();
  const rememberWelcomed = id => {
    if (welcomedIds.size > 600) welcomedIds.clear();
    welcomedIds.add(id);
  };
  const welcomeQueue = [];
  let welcomeRunning = false;
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const herald = document.createElement('div');
  herald.className = 'village-herald';
  herald.hidden = true;
  herald.setAttribute('aria-live', 'polite');
  herald.innerHTML = `
    <span class="herald-portrait" aria-hidden="true"><span class="herald-face">👩‍🌾</span><span class="herald-horn">📢</span></span>
    <span class="herald-body"><b class="herald-title">TRƯỞNG THÔN</b><span class="herald-text"></span></span>`;
  parent.append(herald);
  const heraldText = herald.querySelector('.herald-text');
  let heraldTimer = null;
  const showHerald = (text, ms) => {
    clearTimeout(heraldTimer);
    heraldText.textContent = text;
    herald.hidden = false;
    herald.classList.remove('herald-in');
    void herald.offsetWidth;
    herald.classList.add('herald-in');
    heraldTimer = setTimeout(() => { herald.hidden = true; }, ms);
  };

  const CALLS = [
    'A lô a lô! Bà con ơi, xóm mình có khách mới kìa!',
    'Loa loa! Có người vừa kéo ghế vào xóm, cả nhà nhìn kìa!',
    'Bà con dịch ghế ra chút, có khách mới đang đi vào!'
  ];
  const GREETINGS = [
    name => `Chào ${name} nhé! Trà đá có sẵn, cứ tự nhiên như ở nhà!`,
    name => `Xóm Trade chào ${name}! Ngồi đây xem nến với cả xóm nha!`,
    name => `${name} đến rồi! Cả xóm vỗ tay chào nào!`
  ];
  const NEIGHBOUR_LINES = [
    name => `Chào ${name}!`,
    name => `Ngồi đây nè ${name}!`,
    () => 'Hàng xóm mới! 👋',
    name => `${name} vào lệnh chưa?`
  ];
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const shortName = name => {
    const clean = String(name || 'bạn mới').trim();
    return clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
  };

  const queueWelcome = item => {
    welcomeQueue.push(item);
    if (!welcomeRunning) runNextWelcome();
  };

  const runNextWelcome = () => {
    const item = welcomeQueue.shift();
    if (!item) { welcomeRunning = false; return; }
    welcomeRunning = true;
    const { slot, user } = item;
    // The seat may have been reassigned while this viewer waited their turn.
    if (slot.currentUserId !== user.id) { runNextWelcome(); return; }
    playWelcome(item, welcomeQueue.length, () => setTimeout(runNextWelcome, 350));
  };

  const neighboursOf = slot => slots
    .filter(other => other !== slot && other.currentUserId != null && other.row === slot.row && !other.element.classList.contains('awaiting-newcomer'))
    .map(other => ({ other, d: Math.abs(parseFloat(other.element.style.left) - parseFloat(slot.element.style.left)) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 2)
    .map(entry => entry.other);

  const playWelcome = ({ slot, user, layout, frame, assignClasses }, backlog, done) => {
    const name = shortName(user.name);
    const quick = backlog >= 2 || reduceMotion;
    const walkMs = quick ? 1500 : 2600;
    showHerald(pick(CALLS), walkMs + 400);

    const walker = document.createElement('div');
    walker.className = 'hall-person occupied welcome-walker';
    walker.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'seat-occupant';
    const sprite = frame.cloneNode(true);
    sprite.classList.add('hall-pose', 'active');
    body.append(sprite);
    walker.append(body);
    parent.append(walker);

    // Path: near the camera → up the aisle → sidestep into the seat.
    const start = { x: 540, y: 1840, s: 1.3 };
    const aisle = { x: 540, y: layout.y, s: layout.scale };
    const seat = { x: layout.x, y: layout.y, s: layout.scale };
    const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const t0 = performance.now();
    const step = now => {
      if (slot.currentUserId !== user.id) { walker.remove(); done(); return; }
      const t = Math.min(1, (now - t0) / walkMs);
      const split = .68; // most of the time is spent walking up the aisle
      let x, y, s;
      if (t < split) {
        const k = ease(t / split);
        x = start.x; y = start.y + (aisle.y - start.y) * k; s = start.s + (aisle.s - start.s) * k;
      } else {
        const k = ease((t - split) / (1 - split));
        x = aisle.x + (seat.x - aisle.x) * k; y = aisle.y; s = aisle.s;
      }
      const stride = Math.sin((now - t0) / 115);
      const bob = t < 1 ? Math.abs(stride) * -6 * s : 0;
      walker.style.left = `${x}px`;
      walker.style.top = `${y}px`;
      walker.style.opacity = String(Math.min(1, (now - t0) / 260));
      walker.style.transform = `translateX(-50%) translateY(${bob}px) scale(${s}) rotate(${t < 1 ? stride * 2.2 : 0}deg)`;
      // Paint over the rows the walker is in front of, under the ones behind.
      walker.style.zIndex = String(y > 1538 ? 21 : y > 1407 ? 19 : y > 1282 ? 17 : y > 1163 ? 15 : 13);
      if (t < 1) { requestAnimationFrame(step); return; }

      walker.remove();
      slot.occupantEl.replaceChildren(frame);
      slot.badgeEl.hidden = false;
      assignClasses(true);
      slot.element.classList.add('newcomer-spotlight', 'gesturing');
      slot.gestureEl.textContent = '👋';
      neighboursOf(slot).forEach((other, i) => {
        other.speechEl.textContent = NEIGHBOUR_LINES[(i + Math.floor(Math.random() * 4)) % NEIGHBOUR_LINES.length](name);
        other.element.classList.add('talking', 'greeting-newcomer');
      });
      const greeting = pick(GREETINGS)(name);
      showHerald(greeting, 4200);
      options.onNewcomerSeated?.({ name: user.name, isAmbient: !!user.isAmbient, greeting });
      setTimeout(() => {
        slot.element.classList.remove('just-seated', 'gesturing');
        slot.gestureEl.textContent = '';
        slots.forEach(other => {
          if (other.element.classList.contains('greeting-newcomer')) {
            other.element.classList.remove('talking', 'greeting-newcomer');
            other.speechEl.textContent = '';
          }
        });
      }, 3200);
      setTimeout(() => slot.element.classList.remove('newcomer-spotlight'), 9000);
      done();
    };
    requestAnimationFrame(step);
  };

  const render = hall => {
    if (collective) { pending = hall; return; }
    const leaders = hall?.seats || hall?.leaderboard || [];
    const assigned = buildHallSeatAssignments(leaders, HALL_LAYOUT.length);
    const next = JSON.stringify([hall?.mode, assigned.map(u => u ? [u.id, u.coins, u.rank] : null)]);
    if (next === signature) return;
    signature = next;
    parent.dataset.mode = hall?.mode || 'live';

    HALL_LAYOUT.forEach((layout, index) => {
      const slot = slots[index];
      const user = assigned[index];

      if (!user) {
        slot.currentUserId = null;
        slot.currentUserData = null;
        slot.variant = null;
        slot.frames = [];
        slot.occupantEl.replaceChildren();
        slot.badgeEl.hidden = true;
        // An empty foreground donor seat invites a gift instead of looking broken.
        const donorSeat = index < 4;
        slot.vacantEl.hidden = !donorSeat;
        slot.vacantEl.textContent = donorSeat ? '🎁 Ghế VIP' : '';
        slot.speechEl.textContent = '';
        slot.gestureEl.textContent = '';
        slot.element.className = `hall-person empty${donorSeat ? ' vip-empty' : ''}`;
        slot.element.setAttribute('aria-label', donorSeat ? `Ghế VIP trống ${index + 1}: tặng quà để ngồi` : `Ghế trống ${index + 1}`);
        return;
      }

      const prevUserId = slot.currentUserId;
      const donor = user.coins > 0;
      const isNewArrival = prevUserId !== user.id;

      if (isNewArrival) {
        slot.currentUserId = user.id;
        slot.currentUserData = user;
        // The two meme traders always occupy visible crowd seats; every other
        // participant still receives a normal randomized trader sprite.
        const variant = SPIRITUAL_VARIANT_BY_SEAT[index] ?? (hashId(String(user.id || user.name || index)) % 12);
        slot.variant = variant;

        const frame = createPose(3, 112, variant);
        frame.classList.add('hall-pose', 'active');
        slot.frames = [frame];

        slot.vacantEl.hidden = true;
        slot.badgeEl.hidden = false;
        slot.rankEl.textContent = donor ? (user.coins >= 500 ? `👑${user.rank}` : user.rank) : (index < 4 ? `Top ${index + 1}` : '•');
        slot.nameEl.textContent = user.name;
        fitName(slot.nameEl);
        slot.nameEl.title = `${user.name} · ${donor ? `${user.coins.toLocaleString('vi-VN')} xu` : 'Đang gồng lệnh'}`;

        slot.avatarEl.replaceChildren();
        slot.avatarEl.textContent = user.name.slice(0, 1).toUpperCase();
        if (user.avatar) {
          try {
            const url = new URL(user.avatar);
            if (['https:', 'http:'].includes(url.protocol)) {
              const img = new Image();
              img.src = url.href;
              img.alt = '';
              img.onerror = () => img.remove();
              slot.avatarEl.append(img);
            }
          } catch {}
        }

        const assignClasses = (withWalk = false) => {
          const isSuperVip = donor && user.coins >= 500;
          slot.element.className = `hall-person occupied${withWalk ? ' just-seated' : ''}${user.pinned || index < 4 || isSuperVip ? ' vip front-row' : ''}${isSuperVip ? ' super-vip' : ''}${!donor ? ' participant' : ''}${SPIRITUAL_VARIANT_BY_SEAT[index] != null ? ' spiritual-trader' : ''}${specialVariantClass(slot.variant)}${personalityClasses(index)}`;
          slot.element.setAttribute('aria-label', `${donor ? `Hạng ${user.rank}` : `Ghế trade ${index + 1}`}: ${user.name}${donor ? `, ${user.coins} xu` : ', đang gồng lệnh'}`);
          applySeatBadgeVisual(slot, user);
        };

        if (isInitialBoot) {
          // Seat initial companion slots cleanly on boot without empty room flash
          slot.occupantEl.replaceChildren(frame);
          assignClasses(false);
        } else if (user.fresh && !welcomedIds.has(user.id)) {
          // A viewer who just arrived watches their own character walk in
          // before their name appears: the seat waits empty until they sit.
          rememberWelcomed(user.id);
          slot.badgeEl.hidden = true;
          slot.occupantEl.replaceChildren();
          slot.element.className = 'hall-person empty awaiting-newcomer';
          queueWelcome({ slot, user, layout, frame, assignClasses });
        } else {
          // Rotation swaps are quiet: a short fade per seat, no crowd reaction.
          queueEntrance(() => {
            if (slot.currentUserId !== user.id) return;
            slot.occupantEl.replaceChildren(frame);
            assignClasses(true);
            setTimeout(() => {
              slot.element.classList.remove('just-seated');
            }, 1400);
          });
        }

      } else if (slot.element.classList.contains('awaiting-newcomer')) {
        // Still walking in: keep the seat and name hidden until they sit down.
        slot.currentUserData = user;
      } else {
        // Same occupant already seated: update rank/coins quietly without any re-render flicker
        slot.badgeEl.hidden = false;
        slot.rankEl.textContent = donor ? (user.coins >= 500 ? `👑${user.rank}` : user.rank) : (index < 4 ? `Top ${index + 1}` : '•');
        if (slot.nameEl.textContent !== user.name) { slot.nameEl.textContent = user.name; fitName(slot.nameEl); }
        slot.nameEl.title = `${user.name} · ${donor ? `${user.coins.toLocaleString('vi-VN')} xu` : 'Đang gồng lệnh'}`;
        const hasJustSeated = slot.element.classList.contains('just-seated');
        const keep = ['newcomer-spotlight', 'gesturing', 'talking', 'greeting-newcomer'].filter(c => slot.element.classList.contains(c));
        slot.element.className = `hall-person occupied${hasJustSeated ? ' just-seated' : ''}${user.pinned || index < 4 ? ' vip front-row' : ''}${!donor ? ' participant' : ''}${SPIRITUAL_VARIANT_BY_SEAT[index] != null ? ' spiritual-trader' : ''}${specialVariantClass(slot.variant)}${personalityClasses(index)}`;
        if (keep.length) slot.element.classList.add(...keep);
        applySeatBadgeVisual(slot, user);
      }
    });

    isInitialBoot = false;
  };

  const animate = time => {
    collective = time !== null;
    parent.classList.toggle('collective', collective);
    if (!collective && pending) {
      const next = pending;
      pending = null;
      render(next);
    }
  };

  const setMood = (mood = 'idle', duration = 0) => {
    if (moodTimer) clearTimeout(moodTimer);
    parent.dataset.mood = mood;
    if (duration > 0) {
      moodTimer = setTimeout(() => {
        parent.dataset.mood = 'idle';
        moodTimer = null;
      }, duration);
    }
  };

  // Between server events, stage a living market rhythm: gossip → anticipation
  // → release. Explicit game/news moods always take precedence over this loop.
  setInterval(() => {
    if (parent.dataset.mood && parent.dataset.mood !== 'idle') return;
    ambientScene = (ambientScene + 1) % 3;
    if (ambientScene === 1) setMood('social', 5200);
    else if (ambientScene === 2) setMood('tense', 3800);
  }, 11000);

  // Pre-seed all 28 seats on instantiation so hall is immediately packed with full-body characters
  try {
    render({ seats: [] });
  } catch {}

  let crowdComedyTimers = [];
  const clearCrowdComedy = () => {
    crowdComedyTimers.forEach(t => clearTimeout(t));
    crowdComedyTimers = [];
    slots.forEach(slot => {
      slot.element.classList.remove('crowd-wave-active');
    });
  };

  /**
   * Pick up to `count` seated characters for the upper comedy stage,
   * prioritizing real TikTok viewers mixed with meme traders.
   */
  const getComedyCast = (count = 3) => {
    const shuffle = arr => [...arr].sort(() => Math.random() - 0.5);
    const occupied = slots
      .map((slot, seatIndex) => ({ slot, seatIndex }))
      .filter(({ slot }) => slot.currentUserId != null);
    const real = shuffle(occupied.filter(({ slot }) => !slot.currentUserData?.isAmbient));
    const ambient = shuffle(occupied.filter(({ slot }) => slot.currentUserData?.isAmbient));
    const picked = [...real, ...ambient].slice(0, count).map(({ slot, seatIndex }) => ({
      seatIndex,
      rank: seatIndex + 1,
      name: slot.currentUserData?.name || `Trader #${seatIndex + 1}`,
      avatar: slot.currentUserData?.avatar || '',
      variant: slot.variant ?? 0,
      coins: slot.currentUserData?.coins || 0,
      isAmbient: Boolean(slot.currentUserData?.isAmbient)
    }));
    const fallbacks = [
      { seatIndex: -1, rank: 22, name: 'Ẩn Sĩ Trader', avatar: '', variant: 12, coins: 0, isAmbient: true },
      { seatIndex: -1, rank: 26, name: 'Gà Cầu Nến', avatar: '', variant: 15, coins: 0, isAmbient: true },
      { seatIndex: -1, rank: 19, name: 'Bác Ba Phi', avatar: '', variant: 13, coins: 0, isAmbient: true }
    ];
    while (picked.length < count) {
      picked.push(fallbacks[picked.length % fallbacks.length]);
    }
    return picked;
  };

  const setComedyStageState = (castIndices = [], active = false) => {
    const activeSet = new Set(castIndices.filter(i => Number.isInteger(i) && i >= 0));
    slots.forEach((slot, idx) => {
      const onStage = active && activeSet.has(idx) && slot.currentUserId != null;
      slot.element.classList.toggle('on-comedy-stage', onStage);
      if (slot.vacantEl) {
        const emptyDonorSeat = !onStage && idx < 4 && slot.currentUserId == null;
        slot.vacantEl.textContent = onStage ? '🎭 LÊN SÂN KHẤU' : emptyDonorSeat ? '🎁 Ghế VIP' : '';
        slot.vacantEl.hidden = !onStage && !emptyDonorSeat;
      }
    });
  };

  /**
   * Trigger a staggered upward chain-reaction wave from seated spectators below.
   */
  const triggerCrowdComedy = (lines = []) => {
    clearCrowdComedy();
    const spectators = slots
      .map((slot, idx) => ({ slot, idx }))
      .filter(({ slot }) => slot.currentUserId != null && !slot.element.classList.contains('on-comedy-stage'))
      .sort((a, b) => (b.slot.row || 5) - (a.slot.row || 5) || (Math.random() - 0.5))
      .slice(0, 6);
    const icons = ['🤣', '👏', '🙋', '🍿', '🔥', '😂'];
    spectators.forEach(({ slot }, order) => {
      const line = lines[order % Math.max(1, lines.length)] || CROWD_LINES[order % CROWD_LINES.length];
      const tStart = setTimeout(() => {
        if (slot.currentUserId == null) return;
        slot.speechEl.textContent = line;
        slot.gestureEl.textContent = icons[order % icons.length];
        slot.element.classList.add('talking', 'gesturing', 'action-fomo', 'rise-spot', 'crowd-wave-active');
      }, order * 380);
      const tEnd = setTimeout(() => {
        slot.element.classList.remove('talking', 'gesturing', 'action-fomo', 'rise-spot', 'crowd-wave-active');
        slot.speechEl.textContent = '';
        slot.gestureEl.textContent = '';
      }, order * 380 + 4200);
      crowdComedyTimers.push(tStart, tEnd);
    });
  };

  let stagedBadges = {};
  const applySeatBadgeVisual = (slot, user) => {
    if (!slot || !user) return;
    const badge = stagedBadges[user.id] || stagedBadges[user.name];
    const hasCrown = (badge?.streak || 0) >= 3;
    const hasStar = Boolean(badge?.freeTitle);
    slot.element.classList.toggle('free-crown-trader', hasCrown);
    slot.element.classList.toggle('free-star-trader', hasStar && !hasCrown);
    if (badge?.freeTitle) {
      slot.element.dataset.freeTitle = badge.freeTitle;
      if ((user.coins || 0) <= 0) {
        slot.rankEl.textContent = badge.streak >= 3 ? '👑' : badge.streak >= 2 ? `🔥${badge.streak}` : '💛';
      }
    } else {
      delete slot.element.dataset.freeTitle;
    }
  };

  const applyEngagementBadges = (badgesMap = {}) => {
    stagedBadges = badgesMap || {};
    slots.forEach(slot => {
      if (slot.currentUserId != null && slot.currentUserData) {
        applySeatBadgeVisual(slot, slot.currentUserData);
      }
    });
  };

  // ── Hoạt động riêng của từng người (07/12): ai cũng có lúc quay mặt ra
  // khán giả, ăn bún, uống trà đá, lướt điện thoại, nhún theo nhạc, đứng dậy
  // vươn vai, ngủ gật, vỗ tay… Mỗi ghế có nhịp riêng nên đám đông không bao
  // giờ cùng động tác. Biểu cảm khi quay mặt đổi theo không khí phố (mood).
  const ACTIVITIES = [
    { name: 'turn', weight: 4, ms: [2600, 4200] },
    { name: 'look', weight: 4, ms: [2800, 4600] },
    { name: 'chat', weight: 4, ms: [2600, 4400], prop: ['💬', '🗯️', '🤫'] },
    { name: 'laugh', weight: 3, ms: [1800, 3000], prop: ['🤣', '😂'] },
    { name: 'nod', weight: 2, ms: [1600, 2600] },
    { name: 'eat', weight: 2, ms: [3200, 5200], prop: ['🍜', '🥢', '🍢', '🥖'] },
    { name: 'drink', weight: 2, ms: [2600, 4200], prop: ['🧋', '🥤', '☕', '🍺'] },
    { name: 'phone', weight: 2, ms: [3000, 5000], prop: ['📱'] },
    { name: 'stretch', weight: 2, ms: [1800, 2600], prop: ['🙆'] },
    { name: 'sleep', weight: 1, ms: [4000, 6500], prop: ['💤'] },
    { name: 'clap', weight: 2, ms: [1800, 3000], prop: ['👏'] },
    { name: 'fan', weight: 1, ms: [3000, 5000], prop: ['🪭'] },
    { name: 'dance', weight: 0, ms: [3500, 6000], prop: ['🎵', '🎶', '💃', '🕺'] }
  ];
  const FACES = {
    idle: ['😆', '😜', '🤭', '😏', '🥸', '😎', '🤪', '😋'],
    celebrate: ['🤑', '😎', '🥳', '😍', '🤩'],
    tense: ['😱', '😭', '🥶', '😵‍💫', '🤯', '😤'],
    social: ['😂', '🤣', '😝', '🫢'],
    welcome: ['🥰', '👋', '😊', '🤗']
  };
  const ACT_CLASSES = ACTIVITIES.map(a => `act-${a.name}`);
  const rand = ([lo, hi]) => lo + Math.random() * (hi - lo);
  const chooseActivity = () => {
    const music = document.body.classList.contains('music-live');
    const mood = parent.dataset.mood || 'idle';
    const pool = ACTIVITIES.map(a => ({ ...a, weight: a.name === 'dance' ? (music ? 9 : 0) : a.name === 'turn' && mood !== 'idle' ? 9 : a.name === 'sleep' && mood !== 'idle' ? 0 : a.weight }));
    let r = Math.random() * pool.reduce((s, a) => s + a.weight, 0);
    return pool.find(a => (r -= a.weight) < 0) || pool[0];
  };
  const busy = slot => /(talking|walking-in|awaiting-newcomer|on-comedy-stage|newcomer-spotlight|crowd-wave-active)/.test(slot.element.className);
  const clearActivity = slot => {
    slot.element.classList.remove('acting', ...ACT_CLASSES);
    slot.element.querySelector('.trader-face').textContent = '';
    slot.element.querySelector('.trader-prop').textContent = '';
  };
  const runActivity = slot => {
    if (slot.currentUserId == null || busy(slot) || document.hidden) {
      slot.actTimer = setTimeout(() => runActivity(slot), 2500 + Math.random() * 4000);
      return;
    }
    const act = chooseActivity();
    const mood = parent.dataset.mood || 'idle';
    clearActivity(slot);
    if (act.name === 'turn') slot.element.querySelector('.trader-face').textContent = pick(FACES[mood] || FACES.idle);
    if (act.prop) slot.element.querySelector('.trader-prop').textContent = pick(act.prop);
    slot.element.classList.toggle('look-left', Math.random() < .5);
    slot.element.classList.add('acting', `act-${act.name}`);
    slot.actTimer = setTimeout(() => {
      clearActivity(slot);
      // Nghỉ một lúc trước động tác kế tiếp; nhạc đang phát thì nghỉ ngắn hơn.
      const rest = document.body.classList.contains('music-live') ? [600, 2200] : [1500, 6000];
      slot.actTimer = setTimeout(() => runActivity(slot), rand(rest));
    }, rand(act.ms));
  };
  slots.forEach((slot, i) => { slot.actTimer = setTimeout(() => runActivity(slot), 800 + i * 330 + Math.random() * 5000); });

  setMood('idle');
  stageCrowdTalk();
  setInterval(stageCrowdTalk, 6200);
  // Quán trà đá cần biết khách đang ngồi ghế nào để dắt ra quán rồi về.
  const findSeat = (userId, name) => {
    const index = slots.findIndex(slot => slot.currentUserId != null && (
      (userId && String(slot.currentUserId) === String(userId)) ||
      (name && slot.currentUserData?.name === name)));
    if (index < 0) return null;
    const slot = slots[index];
    return { element: slot.element, occupantEl: slot.occupantEl, layout: HALL_LAYOUT[index], variant: slot.variant };
  };
  return { render, animate, setMood, getComedyCast, setComedyStageState, triggerCrowdComedy, applyEngagementBadges, findSeat };
}
