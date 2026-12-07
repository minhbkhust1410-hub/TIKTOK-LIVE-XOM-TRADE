// Quán trà đá mini ở góc phải dưới sân khấu. Khi có người bình luận rủ đi
// uống, nhân vật của họ rời ghế đi ra quán, cô bán quán đưa đúng loại nước,
// uống xong thì về chỗ. Ai chưa có ghế thì một vị khách vãng lai đi từ mép
// phải vào. Mỗi lần phục vụ một người, tối đa 4 người xếp hàng.
import { createPose } from './temple-art.js?v=hang-rong-v3.3';

const STALL = { x: 1000, y: 1596, scale: .66 }; // chỗ khách đứng uống trước quán
const ENTRY = { x: 1130, y: 1600, scale: .7 }; // khách vãng lai đi vào từ mép phải
const WALK_MS = 2300, DRINK_MS = 3800;
const CALLS = ['Cho {d} cô ơi!', 'Cô ơi, 1 {d}!', 'Làm {d} cho tỉnh!', '{d} đá nhiều nha cô!'];
const REPLIES = ['Có ngay!', 'Của cháu đây!', 'Mát lạnh đây!', 'Uống đi rồi gồng tiếp!'];

const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const pick = list => list[Math.floor(Math.random() * list.length)];
const wait = ms => new Promise(r => setTimeout(r, ms));

export function createTeaStall(stage, hallEl, { findSeat } = {}) {
  const stall = document.createElement('div');
  stall.className = 'tea-stall';
  stall.setAttribute('aria-hidden', 'true');
  stall.innerHTML = `
    <div class="tea-awning"></div>
    <div class="tea-sign">🧊 TRÀ ĐÁ CÔ BA</div>
    <div class="tea-seller"><span class="tea-seller-face">👩‍🍳</span><span class="tea-seller-bubble"></span></div>
    <div class="tea-counter">
      <span>🍵</span><span>🥤</span><span>☕</span><span>🧋</span><span>🍺</span><span>🧃</span>
    </div>
    <div class="tea-stools"><i></i><i></i></div>
    <div class="tea-menu">Gõ <b>"đi uống trà đá"</b> · sting…</div>`;
  hallEl.append(stall); // cùng lớp với ghế để khách đứng trước quầy
  const sellerBubble = stall.querySelector('.tea-seller-bubble');

  const queue = [];
  let busy = false;

  const say = (el, text, ms = 1800) => {
    el.textContent = text;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), ms);
  };

  const walk = (el, from, to, ms) => new Promise(resolve => {
    const t0 = performance.now();
    const step = now => {
      const t = Math.min(1, (now - t0) / ms), k = ease(t);
      const x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k;
      const s = from.scale + (to.scale - from.scale) * k;
      const bob = t < 1 ? Math.abs(Math.sin((now - t0) / 120)) * -5 * s : 0;
      const tilt = t < 1 ? Math.sin((now - t0) / 120) * 3 : 0;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.transform = `translateX(-50%) translateY(${bob}px) scale(${s}) rotate(${tilt}deg)`;
      el.style.zIndex = String(y > 1538 ? 22 : 19);
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });

  async function serve({ nickname, userId, drink }) {
    const seat = findSeat?.(userId, nickname);
    const walker = document.createElement('div');
    walker.className = 'tea-walker hall-person occupied';
    const sprite = seat?.occupantEl?.firstElementChild
      ? seat.occupantEl.firstElementChild.cloneNode(true)
      : createPose(3, 112, Math.floor(Math.random() * 12));
    sprite.classList.add('hall-pose', 'active');
    walker.innerHTML = `<div class="seat-occupant"></div><span class="tea-walker-name"></span><span class="trader-prop"></span><span class="tea-walker-bubble"></span>`;
    walker.querySelector('.seat-occupant').append(sprite);
    walker.querySelector('.tea-walker-name').textContent = nickname || 'Khách vãng lai';
    const bubble = walker.querySelector('.tea-walker-bubble');
    const prop = walker.querySelector('.trader-prop');
    hallEl.append(walker);

    const home = seat ? { x: seat.layout.x, y: seat.layout.y, scale: seat.layout.scale } : ENTRY;
    if (seat) seat.element.classList.add('away-for-tea');
    walker.style.setProperty('--seat-scale', String(STALL.scale));
    try {
      say(bubble, pick(CALLS).replace('{d}', drink.label), 2200);
      await walk(walker, home, STALL, WALK_MS);
      stall.classList.add('serving');
      say(sellerBubble, pick(REPLIES), 1600);
      const fly = document.createElement('span');
      fly.className = 'tea-fly';
      fly.textContent = drink.icon;
      stall.append(fly);
      await wait(700);
      fly.remove();
      stall.classList.remove('serving');
      prop.textContent = drink.icon;
      walker.classList.add('acting', 'act-drink');
      await wait(DRINK_MS);
      walker.classList.remove('act-drink');
      walker.classList.add('act-stretch');
      prop.textContent = drink.id === 'bia' ? '🥴' : '😋';
      await wait(900);
      walker.classList.remove('acting', 'act-stretch');
      prop.textContent = '';
      await walk(walker, STALL, home, WALK_MS);
    } finally {
      walker.remove();
      if (seat) seat.element.classList.remove('away-for-tea');
    }
  }

  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const job = queue.shift();
      try { await serve(job); } catch {}
      await wait(400);
    }
    busy = false;
  }

  return {
    order(job) {
      if (!job?.drink || queue.length >= 4) return;
      queue.push(job);
      pump();
    }
  };
}
