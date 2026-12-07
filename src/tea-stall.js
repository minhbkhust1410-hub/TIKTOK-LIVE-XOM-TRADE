// Quán trà đá mini: nhận ra bình luận rủ đi uống ("đi uống trà đá", "làm chai
// sting", "cà phê sữa đá"...) và chọn đúng loại nước cho cô bán quán đưa.
const strip = text => String(text || '')
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/đ/g, 'd');

// Thứ tự quan trọng: cụm cụ thể đứng trước cụm chung (trà sữa trước trà).
export const TEA_DRINKS = Object.freeze([
  { id: 'tra-sua', label: 'Trà sữa', icon: '🧋', words: ['tra sua', 'tra trau', 'milk tea', 'tran chau'] },
  { id: 'tra-chanh', label: 'Trà chanh', icon: '🍋', words: ['tra chanh', 'tra quat'] },
  { id: 'sting', label: 'Sting dâu', icon: '🥤', words: ['sting'] },
  { id: 'ca-phe', label: 'Cà phê sữa đá', icon: '☕', words: ['ca phe', 'cafe', 'caphe', 'cf ', 'bac xiu', 'nau da', 'den da', 'coffee'] },
  { id: 'nuoc-mia', label: 'Nước mía', icon: '🧃', words: ['nuoc mia'] },
  { id: 'dua', label: 'Nước dừa', icon: '🥥', words: ['nuoc dua', 'trai dua'] },
  { id: 'sinh-to', label: 'Sinh tố', icon: '🍹', words: ['sinh to', 'nuoc ep'] },
  { id: 'bia', label: 'Bia', icon: '🍺', words: ['bia', 'beer', '333', 'tiger', 'heineken', 'saigon do', 'nhau', 'zo zo', 'dzo'] },
  { id: 'coca', label: 'Coca', icon: '🥤', words: ['coca', 'coke', 'pepsi', 'nuoc ngot', '7up', 'sprite', 'fanta', 'number 1', 'bo huc', 'redbull', 'red bull', 'warrior'] },
  { id: 'tra-da', label: 'Trà đá', icon: '🍵', words: ['tra da', 'tra', 'nuoc loc', 'khat'] }
]);

const DRINK_INTENT = /\b(uong|lam (?:ly|coc|chai|lon|ca|cai|tra|ngum)|cho (?:ly|coc|chai|lon)|mot (?:ly|coc|chai|lon)|1 (?:ly|coc|chai|lon)|khat|quan nuoc|tra da|ca phe|cafe|sting|tra sua|nuoc mia|bia|nhau|dzo|zo zo)\b/;

const hasWord = (text, word) => word.endsWith(' ')
  ? (` ${text} `).includes(` ${word}`)
  : new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(text);

// Trả về loại nước nếu bình luận rủ đi uống, ngược lại trả về null.
export function detectDrink(comment) {
  const text = strip(comment).replace(/\s+/g, ' ').trim();
  if (!text || text.length > 160) return null;
  if (!DRINK_INTENT.test(text)) return null;
  for (const drink of TEA_DRINKS) {
    if (drink.words.some(word => hasWord(text, word))) return { id: drink.id, label: drink.label, icon: drink.icon };
  }
  // "đi uống", "khát quá" mà không nói loại nào thì mời trà đá.
  const tea = TEA_DRINKS.at(-1);
  return { id: tea.id, label: tea.label, icon: tea.icon };
}

// Mỗi người 1 lần mỗi 45 giây, cả quán tối đa 6 lượt mỗi phút để không loạn.
export function createTeaStallGate({ perUserMs = 45000, perMinute = 6, now = () => Date.now() } = {}) {
  const lastByUser = new Map();
  const recent = [];
  return comment => {
    const t = now();
    while (recent.length && t - recent[0] > 60000) recent.shift();
    if (recent.length >= perMinute) return false;
    const key = String(comment.userId || comment.nickname || '');
    if (!key) return false;
    if (t - (lastByUser.get(key) || 0) < perUserMs) return false;
    lastByUser.set(key, t);
    if (lastByUser.size > 2000) lastByUser.delete(lastByUser.keys().next().value);
    recent.push(t);
    return true;
  };
}
