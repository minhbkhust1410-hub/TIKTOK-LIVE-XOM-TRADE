// Nhạc nền Xóm Trade: phát 1 bài lặp lại, hoặc phát cả danh sách theo thể loại
// (xáo bài, chuyển bài mượt bằng cách giảm dần bài cũ và tăng dần bài mới).
import { musicURL } from './music-files.js?v=hang-rong-v2.0';

export const MUSIC_GENRES = [
  { id: 'hang-rong', label: 'Hàng rong Xóm Trade' },
  { id: 'remix-edm', label: 'Remix / EDM sôi động' },
  { id: 'pop-vui', label: 'Pop vui tươi' },
  { id: 'funk-jazz', label: 'Funk / Jazz / Swing' },
  { id: 'lofi-chill', label: 'Lo-fi / Chill' },
  { id: 'acoustic', label: 'Piano / Nhẹ nhàng' },
  { id: 'khac', label: 'Khác' }
];
export const MUSIC_GENRE_IDS = MUSIC_GENRES.map(g => g.id);

// File nhỏ hơn mức này là file giữ chỗ / hỏng, không đưa vào danh sách phát.
export const MIN_PLAYLIST_BYTES = 64 * 1024;
export const CROSSFADE_SEC = 4;

export function playlistTracks(tracks = [], genres = []) {
  const wanted = new Set((genres || []).filter(Boolean));
  const seen = new Set();
  return tracks.filter(track => {
    if (!track?.url || (track.size != null && track.size < MIN_PLAYLIST_BYTES)) return false;
    if (wanted.size && !wanted.has(track.genre || 'khac')) return false;
    // Cùng một bài có cả bản WAV và MP3 thì chỉ phát một lần.
    const key = String(track.file).replace(/\.[^.]+$/, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Xáo bài (Fisher-Yates) và tránh lặp lại ngay bài vừa phát.
export function shuffledQueue(tracks, lastFile = '', random = Math.random) {
  const queue = [...tracks];
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  if (queue.length > 1 && queue[0].file === lastFile) queue.push(queue.shift());
  return queue;
}

export function trackCredit(track) {
  if (!track) return '';
  const who = track.artist ? ` – ${track.artist}` : '';
  const license = track.license ? ` (${track.license})` : '';
  return `🎵 ${track.title}${who}${license}`;
}

export function createMusicPlayer({ onError = () => {}, onTrackStart = () => {}, fetchCatalog } = {}) {
  let settings = { enabled: false, mode: 'single', file: '', genres: [], volume: .35, duck: 1 };
  let current = null; // { audio, track, fade, fadeTarget }
  const fading = []; // các bài cũ đang giảm dần
  let queue = [];
  let catalog = [];
  let catalogAt = 0;
  let playlistKey = '';
  let lastFile = '';
  let timer = null;
  let blocked = false;
  let loading = false;
  let onBlocked = () => {};

  const level = entry => Math.max(0, Math.min(1, settings.volume * settings.duck * entry.fade));
  const applyVolume = () => {
    if (current) current.audio.volume = level(current);
    for (const f of fading) f.audio.volume = level(f);
  };

  function stopEntry(entry) {
    if (!entry) return;
    entry.audio.pause();
    entry.audio.removeAttribute('src');
    try { entry.audio.load(); } catch {}
  }

  function play(entry) {
    const p = entry.audio.play();
    if (p?.then) {
      p.then(() => { blocked = false; onBlocked(false); }).catch(() => { blocked = true; onBlocked(true); });
    }
  }

  function start(track, { loop = false, fadeIn = 0 } = {}) {
    const audio = new Audio(track.url);
    audio.loop = loop;
    audio.preload = 'auto';
    const entry = { audio, track, fade: fadeIn ? 0 : 1, fadeStep: fadeIn ? 1 / (fadeIn * 10) : 0 };
    audio.onerror = () => {
      onError(track);
      if (settings.mode === 'playlist' && current === entry) {
        // Bài hỏng thì bỏ qua, sang bài khác sau một nhịp.
        setTimeout(() => { if (current === entry) next(); }, 1500);
      }
    };
    audio.onended = () => { if (current === entry && settings.mode === 'playlist') next(0); };
    current = entry;
    lastFile = track.file;
    applyVolume();
    play(entry);
    if (settings.mode === 'playlist') onTrackStart(track);
    return entry;
  }

  async function loadCatalog(force = false) {
    if (!fetchCatalog) return catalog;
    if (!force && catalogAt && Date.now() - catalogAt < (catalog.length ? 5 * 60_000 : 30_000)) return catalog;
    try {
      catalog = await fetchCatalog();
      catalogAt = Date.now();
    } catch {
      catalogAt = Date.now();
    }
    return catalog;
  }

  function next(fadeSec = CROSSFADE_SEC) {
    const list = playlistTracks(catalog, settings.genres);
    if (!list.length) { fadeOutCurrent(1); return; }
    if (!queue.length) queue = shuffledQueue(list, lastFile);
    const track = queue.shift();
    fadeOutCurrent(fadeSec);
    start(track, { fadeIn: fadeSec });
  }

  function fadeOutCurrent(fadeSec = CROSSFADE_SEC) {
    if (!current) return;
    if (fadeSec > 0) {
      current.fadeStep = -1 / (fadeSec * 10);
      fading.push(current);
    } else {
      stopEntry(current);
    }
    current = null;
  }

  function tick() {
    for (let i = fading.length - 1; i >= 0; i--) {
      const f = fading[i];
      f.fade = Math.max(0, f.fade + f.fadeStep);
      if (f.fade <= 0) { stopEntry(f); fading.splice(i, 1); }
    }
    if (current && current.fadeStep > 0) {
      current.fade = Math.min(1, current.fade + current.fadeStep);
      if (current.fade >= 1) current.fadeStep = 0;
    }
    // Gần hết bài thì bắt đầu chuyển sang bài kế, hai bài đan vào nhau.
    if (current && settings.mode === 'playlist' && !current.audio.loop) {
      const { duration, currentTime } = current.audio;
      if (Number.isFinite(duration) && duration > CROSSFADE_SEC * 3 && duration - currentTime <= CROSSFADE_SEC) next();
    }
    applyVolume();
    if (!current && !fading.length) { clearInterval(timer); timer = null; }
  }

  function ensureTimer() {
    if (!timer) timer = setInterval(tick, 100);
  }

  async function update(next_) {
    settings = { ...settings, ...next_ };
    if (!settings.enabled) { pause(); return; }
    if (settings.mode === 'playlist') {
      const key = `playlist:${[...settings.genres].sort().join(',')}`;
      if (loading) return; // đang tải danh sách bài, lần gọi sau sẽ áp dụng
      if (key !== playlistKey || !current) {
        const genresChanged = key !== playlistKey;
        playlistKey = key;
        loading = true;
        try { await loadCatalog(genresChanged); } finally { loading = false; }
        if (!settings.enabled || settings.mode !== 'playlist') return;
        if (genresChanged) queue = [];
        if (genresChanged || !current) next(current ? CROSSFADE_SEC : 1.5);
      } else if (current.audio.paused) {
        play(current);
      }
    } else {
      const key = `single:${settings.file}`;
      if (!settings.file) { pause(); playlistKey = ''; return; }
      if (key !== playlistKey || !current) {
        playlistKey = key;
        queue = [];
        const hadMusic = Boolean(current);
        fadeOutCurrent(hadMusic ? 2 : 0);
        start({ file: settings.file, url: musicURL(settings.file), title: settings.file }, { loop: true, fadeIn: hadMusic ? 2 : 0 });
      } else if (current.audio.paused) {
        play(current);
      }
    }
    ensureTimer();
    applyVolume();
  }

  function pause() {
    for (const f of fading.splice(0)) stopEntry(f);
    current?.audio.pause();
  }

  return {
    update,
    pause,
    skip: () => { if (settings.mode === 'playlist' && settings.enabled) { next(); ensureTimer(); } },
    refreshCatalog: () => loadCatalog(true),
    setBlockedHandler: fn => { onBlocked = fn; },
    get blocked() { return blocked; },
    get nowPlaying() { return current?.track || null; }
  };
}
