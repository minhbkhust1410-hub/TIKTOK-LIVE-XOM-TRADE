// Shared tiers, top-donor ranking limit and the bounded rotating hall viewport.
export const SCENE_VERSION = 'wooden-temple-v2';
export const RUNTIME_REVISION = 'wooden-temple-v2.7';
export const HALL_CAPACITY = 40;
// 07/12 tối: thêm hàng khách thứ 4, người nhỏ lại → 36 ghế nhìn thấy.
export const VISIBLE_HALL_CAPACITY = 36;
export const PINNED_DONORS = 4;
export const HALL_ROTATION_MS = 10000;
// A new viewer keeps a fixed front guest seat this long so they can watch
// themselves walk in and sit down, whatever page the rotation is on.
export const NEWCOMER_SPOTLIGHT_MS = 30000;
// Guest-seat indexes (seat index minus the 4 donor seats) used for newcomers:
// nearest guest row, next to the aisle first; meme-character seats are avoided.
export const NEWCOMER_GUEST_SLOTS = Object.freeze([16, 17, 19, 20, 21]);
export const GIFT_TIERS = Object.freeze([
  { min: 1, label: 'Bói quẻ nến', action: 'fortune', icon: 'fortune' },
  { min: 3, label: 'Thắp nhang gồng lệnh', action: 'incense', icon: 'incense' },
  { min: 5, label: 'Hoa sen chốt lời', action: 'lotus', icon: 'lotus' },
  { min: 10, label: 'Hoa đăng về bờ', action: 'prayer', icon: 'lantern' },
  { min: 30, label: 'Mâm lễ xả xui', action: 'fruit', icon: 'fruit' },
  { min: 100, label: 'Chuông tỉnh tâm', action: 'bell', icon: 'bell' },
  { min: 500, label: 'Cột xanh chọc trời', action: 'grand', icon: 'halo' },
]);
export const giftTier = coins => GIFT_TIERS.findLast(tier => coins >= tier.min);

export const AUTO_FEATURE_META = Object.freeze([
  { key: 'comedy', label: '🎬 Tiểu phẩm Sân Khấu (>10p, tắt chart)' },
  { key: 'candleDuel', label: '🕯️ Kèo Phán Nến M3 & Phong Thần' },
  { key: 'marketPulse', label: '📈 Đám đông & Cún phản ứng giá thật' },
  { key: 'fomoBar', label: '🔥 Thanh mồi tim & đếm ngược FOMO' },
  { key: 'spotlightFocus', label: '📱 Gọn màn hình khi có cao trào' },
  { key: 'legend', label: '🏛️ Huyền thoại phát biểu tự động' },
  { key: 'but', label: '🧙 Ông Bụt Hoàn Phí (~10p tự động)' },
  { key: 'tug', label: '⚔️ Đấu trường Kéo Co tự động' },
  { key: 'wheel', label: '☸️ Vòng Xoay Định Mệnh tự động' },
  { key: 'siren', label: '🚨 Còi Quét Thanh Khoản tự động' },
  { key: 'news', label: '📰 Bản Tin Nóng Phố Wall tự động' },
  { key: 'rituals', label: '🕯️ Nghi thức mẫu tự động' },
  { key: 'crowd', label: '👥 Khách & Chat ảo khi rảnh' },
]);
export const AUTO_FEATURE_KEYS = Object.freeze(AUTO_FEATURE_META.map(item => item.key));
export const DEFAULT_AUTO_FEATURES = Object.freeze(
  Object.fromEntries(AUTO_FEATURE_KEYS.map(key => [key, key !== 'crowd']))
);
export const normalizeAutoFeatures = input => Object.fromEntries(
  AUTO_FEATURE_KEYS.map(key => [key, key === 'crowd' ? input?.[key] === true : input?.[key] !== false])
);

export const CHART_MODES = Object.freeze(['mt5-dark', 'mt5-classic', 'obs-transparent', 'tradingview']);
export const normalizeChartMode = mode => CHART_MODES.includes(String(mode || '')) ? String(mode) : 'mt5-dark';

// Street perspective: guest row 1 is farthest from the camera (top, smallest)
// and row 3 nearest; row 0 — the four pinned donors — sits in the foreground
// (bottom, biggest). Seats fan out from a central aisle that the performer
// walks up, alternating left and right. Rows are spaced so a nearer row never
// covers the name badge of the row behind it, and neighbours never overlap.
export const HALL_AISLE = Object.freeze({ left: 428, right: 652 });
export const GUESTS_PER_ROW = 8;
const GUEST_ROWS = Object.freeze([
  null,
  { y: 1050, spacing: 112, scale: .52 },
  { y: 1163, spacing: 112, scale: .56 },
  { y: 1282, spacing: 112, scale: .60 },
  { y: 1407, spacing: 112, scale: .64 },
]);
// Bố cục 07/12: người nhỏ lại và dồn lên trên để chừa đáy màn hình cho bình
// luận TikTok; bảng tên và bong bóng chat được phóng ngược lại (CSS zoom) nên
// chữ luôn hiển thị đúng cỡ, sắc nét.
// Hàng VIP khít lại để góc phải dưới làm quán trà đá.
const DONOR_ROW = Object.freeze({ y: 1538, spacing: 150, scale: .68, inset: 0 });
export const HALL_LAYOUT = Object.freeze(Array.from({ length: VISIBLE_HALL_CAPACITY }, (_, index) => {
  const front = index < 4, offset = front ? index : index - 4;
  const row = front ? 0 : 1 + Math.floor(offset / GUESTS_PER_ROW);
  const column = Math.floor(offset % (front ? 4 : GUESTS_PER_ROW) / 2), right = offset % 2;
  const spec = front ? DONOR_ROW : GUEST_ROWS[row];
  const inset = front ? DONOR_ROW.inset : 0;
  return { rank: index + 1, row, column, side: right ? 'right' : 'left',
    x: (spec.shift || 0) + (right ? HALL_AISLE.right + inset + column * spec.spacing : HALL_AISLE.left - inset - column * spec.spacing),
    y: spec.y, scale: spec.scale };
}));
