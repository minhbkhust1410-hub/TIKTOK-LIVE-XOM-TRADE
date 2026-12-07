// Đèn sân khấu phủ lên phố Xóm Trade.  Mỗi thể loại nhạc là một "chế độ":
// màu đèn, nhịp quét và bảng tên riêng.  Đổi thể loại thì cả phố chuyển cảnh:
// tối lại một nhịp, đèn bật mạnh rồi lắng xuống, bảng tên thể loại trượt vào.
// Bài order: đèn dồn về giữa thành một cột vàng, hiện tên người order.

export const STAGE_THEMES = {
  'hang-rong': { icon: '🏮', name: 'HÀNG RONG XÓM TRADE', colors: ['#ffb347', '#ffd27a', '#ff8a3d'], sweep: 9 },
  'remix-viet': { icon: '🔥', name: 'REMIX VIỆT', colors: ['#ff3b6b', '#ffcc00', '#00e5ff'], sweep: 2.2, strobe: true },
  vpop: { icon: '💖', name: 'NHẠC VIỆT', colors: ['#fb7185', '#fda4af', '#c084fc'], sweep: 8 },
  'remix-edm': { icon: '⚡', name: 'REMIX · EDM', colors: ['#ff2bd6', '#22d3ee', '#a855f7'], sweep: 2.6, strobe: true },
  'pop-vui': { icon: '🎉', name: 'POP VUI TƯƠI', colors: ['#ff7eb6', '#ffe066', '#7dd3fc'], sweep: 4.2 },
  'funk-jazz': { icon: '🎷', name: 'FUNK · JAZZ · SWING', colors: ['#a78bfa', '#fbbf24', '#f472b6'], sweep: 6 },
  'lofi-chill': { icon: '☕', name: 'LO-FI · CHILL', colors: ['#5eead4', '#60a5fa', '#c4b5fd'], sweep: 10 },
  acoustic: { icon: '🎹', name: 'PIANO NHẸ NHÀNG', colors: ['#f8fafc', '#fde68a', '#e0f2fe'], sweep: 12 },
  khac: { icon: '🎵', name: 'NHẠC XÓM TRADE', colors: ['#fcd34d', '#93c5fd', '#f9a8d4'], sweep: 7 },
  order: { icon: '🎤', name: 'BÀI ORDER', colors: ['#ffd700', '#fff3b0', '#ffb800'], sweep: 0 },
  show: { icon: '🎙️', name: 'SHOW CA NHẠC', colors: ['#f472b6', '#facc15', '#38bdf8'], sweep: 5 }
};

const BEAMS = [
  { x: 8, tilt: 16 }, { x: 28, tilt: 7 }, { x: 50, tilt: 0 }, { x: 72, tilt: -7 }, { x: 92, tilt: -16 }
];

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export function createStageLights(parent) {
  const root = el('div', 'stage-lights');
  root.setAttribute('aria-hidden', 'true');
  // Lớp tối làm nền cho đèn nổi lên, lớp sáng cộng màu (screen) cho tia đèn.
  const dim = el('div', 'stage-dim');
  const glow = el('div', 'stage-glow');
  const haze = el('div', 'stage-haze');
  glow.append(haze);
  const beams = BEAMS.map((b, i) => {
    const beam = el('div', i === 2 ? 'stage-beam center' : 'stage-beam');
    beam.style.setProperty('--x', `${b.x}%`);
    beam.style.setProperty('--tilt', `${b.tilt}deg`);
    beam.style.setProperty('--delay', `${-i * .7}s`);
    glow.append(beam);
    return beam;
  });
  glow.append(el('div', 'stage-floor'));
  const banner = el('div', 'stage-banner');
  const bannerIcon = el('span', 'stage-banner-icon');
  const bannerText = el('b', 'stage-banner-title');
  const bannerSub = el('small', 'stage-banner-sub');
  banner.append(bannerIcon, bannerText, bannerSub);
  const orderCard = el('div', 'stage-order-card');
  orderCard.hidden = true;
  root.append(dim, glow, banner);
  // Thẻ bài order nằm ngoài lớp đèn để luôn nổi trên nhân vật đi lại.
  parent.append(orderCard);
  parent.append(root);

  let mode = '';
  let switchTimer = null;
  let bannerTimer = null;

  function applyTheme(id) {
    const theme = STAGE_THEMES[id] || STAGE_THEMES.khac;
    root.dataset.mode = id;
    beams.forEach((beam, i) => beam.style.setProperty('--c', theme.colors[i % theme.colors.length]));
    root.style.setProperty('--c1', theme.colors[0]);
    root.style.setProperty('--c2', theme.colors[1]);
    root.style.setProperty('--sweep', `${theme.sweep || 6}s`);
    root.classList.toggle('strobe', Boolean(theme.strobe));
    return theme;
  }

  function showBanner(theme, sub, holdMs = 3600) {
    bannerIcon.textContent = theme.icon;
    bannerText.textContent = theme.name;
    bannerSub.textContent = sub || '';
    banner.classList.remove('show');
    void banner.offsetWidth; // chạy lại hiệu ứng trượt vào
    banner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => banner.classList.remove('show'), holdMs);
  }

  function transition() {
    root.classList.remove('switching');
    void root.offsetWidth;
    root.classList.add('switching', 'on');
    clearTimeout(switchTimer);
    switchTimer = setTimeout(() => root.classList.remove('switching'), 2600);
  }

  return {
    get mode() { return mode; },
    // Gọi mỗi lần bắt đầu một bài.  Chỉ chuyển cảnh khi đổi thể loại.
    setTrack(track) {
      if (!track) return;
      const id = track.isOrder ? 'order' : (STAGE_THEMES[track.genre] ? track.genre : 'khac');
      const credit = track.artist ? `${track.title} – ${track.artist}` : track.title;
      if (id === mode && !track.isOrder) return;
      mode = id;
      const theme = applyTheme(id);
      transition();
      if (track.isOrder) banner.classList.remove('show'); // thẻ bài order đã đủ thông tin
      else if (track.isShow) showBanner({ ...theme, icon: `🎙️${theme.icon}`, name: `SHOW CA NHẠC · ${theme.name}` }, credit, 4600);
      else showBanner({ ...theme, name: `CHẾ ĐỘ ${theme.name}` }, credit);
    },
    // Thẻ bài order đang phát + 3 bài kế tiếp trong hàng chờ.
    showOrders(orders) {
      const current = orders?.current;
      if (!current) { orderCard.hidden = true; root.classList.remove('order-live'); return; }
      root.classList.add('order-live', 'on');
      orderCard.hidden = false;
      const head = el('div', 'stage-order-now');
      head.append(el('span', 'stage-order-tag', '🎤 ĐANG PHÁT BÀI ORDER'), el('b', '', `#${current.code} ${current.title}`), el('small', '', `của @${current.nickname}${current.coins ? ` · ${current.coins} xu` : ''}`));
      const next = (orders.queue || []).slice(0, 3).map((o, i) => el('li', '', `${i + 1}. #${o.code} ${o.title} · @${o.nickname}`));
      const list = el('ol', 'stage-order-next');
      list.append(...next);
      orderCard.replaceChildren(head, ...(next.length ? [el('div', 'stage-order-next-title', 'Hàng chờ'), list] : []));
    },
    off() { root.classList.remove('on', 'order-live'); orderCard.hidden = true; mode = ''; }
  };
}
