import { RUNTIME_REVISION, AUTO_FEATURE_META, AUTO_FEATURE_KEYS } from './experience.js?v=wooden-v2.10';
import { resolveWsUrl } from './ws-url.js';
const $ = id => document.getElementById(id);
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n || 0).toLocaleString('vi-VN');
let state, draftRules = [], initialized = false, feedbackTimer, sampleAudio, fortuneCatalog, musicTracks = [], musicLoaded = false;
function renderMusicOptions(selected = state?.config.musicFile || '') {
  const select = $('musicFile');
  const option = (value,label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; return o; };
  select.replaceChildren(option('','Tắt nhạc nền'),...musicTracks.map(t => option(t.file,t.title)));
  if (selected && !musicTracks.some(t => t.file === selected)) select.append(option(selected,selected + (musicLoaded ? ' · Không tìm thấy file' : '')));
  select.value = selected;
}
async function loadMusic() {
  $('refreshMusic').disabled = true;
  try {
    const response = await fetch('/api/music',{cache:'no-store'});
    if (!response.ok) throw new Error('Mở lại tool để nạp danh sách nhạc mới.');
    const catalog = await response.json();
    const selected = initialized ? $('musicFile').value : state?.config.musicFile || '';
    musicTracks = catalog.tracks; musicLoaded = true; renderMusicOptions(selected);
    $('musicStatus').textContent = `${musicTracks.length} bài có sẵn · Chọn bài để đổi và lưu ngay.`;
  } catch (e) {
    $('musicStatus').textContent = e.message; throw e;
  } finally { $('refreshMusic').disabled = false; }
}
let musicGenreList = [], lastMusicKey = '';
const MIN_PLAYLIST_BYTES = 64 * 1024;
function playableCount(genres) {
  const keys = new Set();
  for (const t of musicTracks) {
    if (t.size != null && t.size < MIN_PLAYLIST_BYTES) continue;
    if (genres.length && !genres.includes(t.genre || 'khac')) continue;
    keys.add(t.file.replace(/\.[^.]+$/, ''));
  }
  return keys.size;
}
function renderMusicMode() {
  const config = state?.config || {};
  const mode = config.musicMode === 'playlist' ? 'playlist' : 'single';
  $('musicMode').value = mode;
  $('musicGenreBox').hidden = mode !== 'playlist';
  $('musicFileField').hidden = mode === 'playlist';
  const chosen = config.musicGenres || [];
  const box = $('musicGenres');
  box.replaceChildren(...musicGenreList.map(g => {
    const n = playableCount([g.id]);
    const label = document.createElement('label'); label.className = 'check';
    const input = document.createElement('input'); input.type = 'checkbox'; input.value = g.id; input.checked = chosen.includes(g.id);
    input.onchange = () => attempt(async () => {
      const genres = [...box.querySelectorAll('input:checked')].map(i => i.value);
      await api('config', { ...state.config, musicGenres: genres }, 'PUT');
      feedback(genres.length ? 'Đã chọn thể loại: ' + genres.map(id => musicGenreList.find(x => x.id === id)?.label || id).join(', ') : 'Phát tất cả thể loại.');
    });
    label.append(input, document.createTextNode(` ${g.label} · ${n} bài`));
    return label;
  }));
  $('musicPlaylistStatus').textContent = `Danh sách đang có ${playableCount(chosen)} bài để phát. Nhạc tự giảm khi giọng đọc chạy.`;
}
async function loadMusicGenres() {
  const response = await fetch('/api/music', { cache: 'no-store' });
  if (response.ok) musicGenreList = (await response.json()).genres || [];
  renderMusicMode();
}
attempt(loadMusic).then(() => attempt(loadMusicGenres));
$('refreshMusic').onclick = () => attempt(async () => { await loadMusic(); await loadMusicGenres(); });
$('musicMode').onchange = () => attempt(async () => {
  const mode = $('musicMode').value;
  await api('config', { ...state.config, musicMode: mode }, 'PUT');
  feedback(mode === 'playlist' ? 'Đã bật danh sách phát nhạc nền.' : 'Đã chuyển về phát một bài.');
});
function showSongsText(list = []) { return list.map(x => [`https://youtu.be/${x.videoId}`, x.title, x.artist, x.genre].join(' | ')).join('\n'); }
function renderShow() {
  const show = state?.config?.show || {};
  if (document.activeElement !== $('showEnabled')) $('showEnabled').checked = show.enabled === true;
  if (document.activeElement !== $('showRatio')) { $('showRatio').value = Math.round((show.ratio ?? .7) * 100); $('showRatioValue').value = `${$('showRatio').value}% show · ${100 - $('showRatio').value}% nhạc nền`; }
  if (document.activeElement !== $('showBlockSize')) $('showBlockSize').value = show.blockSize ?? 3;
  if (document.activeElement !== $('showVolume')) { $('showVolume').value = Math.round((show.volume ?? .8) * 100); $('showVolumeValue').value = $('showVolume').value + '%'; }
  const songs = state?.config?.showSongs || [];
  if (document.activeElement !== $('showSongs') && $('showSongs').dataset.dirty !== '1') $('showSongs').value = showSongsText(songs);
  $('showSongsStatus').textContent = `${songs.length} bài trong danh sách show.`;
}
const saveShow = patch => attempt(async () => { await api('config', { ...state.config, show: { ...(state.config.show || {}), ...patch } }, 'PUT'); feedback('Đã lưu thiết lập show ca nhạc.'); });
$('showEnabled').onchange = () => saveShow({ enabled: $('showEnabled').checked });
$('showRatio').oninput = () => { $('showRatioValue').value = `${$('showRatio').value}% show · ${100 - $('showRatio').value}% nhạc nền`; };
$('showRatio').onchange = () => saveShow({ ratio: Number($('showRatio').value) / 100 });
$('showBlockSize').onchange = () => saveShow({ blockSize: Number($('showBlockSize').value) || 3 });
$('showVolume').oninput = () => { $('showVolumeValue').value = $('showVolume').value + '%'; };
$('showVolume').onchange = () => saveShow({ volume: Number($('showVolume').value) / 100 });
$('showSongs').oninput = () => { $('showSongs').dataset.dirty = '1'; };
$('saveShowSongs').onclick = () => attempt(async () => {
  const lines = $('showSongs').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const songs = lines.map(line => { const [url = '', title = '', artist = '', genre = ''] = line.split('|').map(x => x.trim()); return { url, title, artist, genre: genre || 'khac' }; });
  await api('config', { ...state.config, showSongs: songs }, 'PUT');
  $('showSongs').dataset.dirty = '';
  const saved = state.config.showSongs?.length ?? 0;
  feedback(`Đã lưu danh sách show. Dòng không có link YouTube hợp lệ sẽ bị bỏ qua.`);
  renderShow();
});
function renderMusicOrders() {
  const o = state?.musicOrders; if (!o) return;
  const cfg = state.config.musicOrder || {};
  if (document.activeElement !== $('musicOrderEnabled')) $('musicOrderEnabled').checked = cfg.enabled === true;
  if (document.activeElement !== $('musicOrderMinCoins')) $('musicOrderMinCoins').value = cfg.minCoins ?? 10;
  if (document.activeElement !== $('musicOrderVolume')) { $('musicOrderVolume').value = Math.round((cfg.volume ?? .8) * 100); $('musicOrderVolumeValue').value = $('musicOrderVolume').value + '%'; }
  $('musicOrderNow').textContent = o.current ? `Đang phát: #${o.current.code} ${o.current.title} · @${o.current.nickname}${o.current.coins ? ` (${o.current.coins} xu)` : ''}` : 'Chưa có bài order đang phát.';
  $('musicOrderQueue').replaceChildren(...(o.queue || []).map(item => {
    const li = document.createElement('li');
    li.textContent = `#${item.code} ${item.title} · @${item.nickname}${item.coins ? ` (${item.coins} xu)` : ''} `;
    const rm = document.createElement('button'); rm.type = 'button'; rm.textContent = 'Bỏ'; rm.style.minHeight = '30px'; rm.style.padding = '2px 10px';
    rm.onclick = () => attempt(async () => { await api('music/orders/remove', { id: item.id }); feedback('Đã bỏ bài khỏi hàng chờ.'); });
    li.append(rm); return li;
  }));
}
const saveMusicOrder = patch => attempt(async () => { await api('config', { ...state.config, musicOrder: { ...(state.config.musicOrder || {}), ...patch } }, 'PUT'); feedback('Đã lưu thiết lập order nhạc.'); });
$('musicOrderEnabled').onchange = () => saveMusicOrder({ enabled: $('musicOrderEnabled').checked });
$('musicOrderMinCoins').onchange = () => saveMusicOrder({ minCoins: Number($('musicOrderMinCoins').value) || 10 });
$('musicOrderVolume').oninput = () => { $('musicOrderVolumeValue').value = $('musicOrderVolume').value + '%'; };
$('musicOrderVolume').onchange = () => saveMusicOrder({ volume: Number($('musicOrderVolume').value) / 100 });
$('musicOrderAdd').onclick = () => attempt(async () => { const r = await api('music/orders/add', { code: Number($('musicOrderCode').value) }); feedback(r.status === 'queued' ? 'Đã thêm bài vào hàng chờ.' : 'Không thêm được: ' + r.status, r.status !== 'queued'); });
$('musicOrderSkip').onclick = () => attempt(async () => { await api('music/skip', {}); feedback('Đã chuyển bài.'); });
$('musicOrderClear').onclick = () => attempt(async () => { await api('music/orders/clear', {}); feedback('Đã xóa hàng chờ order nhạc.'); });
$('skipMusic').onclick = () => attempt(async () => { await api('music/skip', {}); feedback('Đã chuyển sang bài tiếp theo.'); });
$('musicFile').onchange = () => attempt(async () => {
  const selected = $('musicFile').value;
  $('musicFile').disabled = true;
  try {
    await api('config',{...state.config,musicFile:selected},'PUT');
    feedback(selected ? 'Đã đổi nhạc nền: ' + (musicTracks.find(t => t.file === selected)?.title || selected) : 'Đã tắt nhạc nền.');
  } catch (e) { renderMusicOptions(); throw e; }
  finally { $('musicFile').disabled = false; }
});
for (const [id, key] of [['boardVisible', 'showRitualBoard'], ['topVisible', 'showLeaderboard'], ['tugVisible', 'showTugArena']]) $(id)?.addEventListener('change', () => attempt(async () => { await api('config', { ...state.config, [key]: $(id).checked }, 'PUT'); feedback('Đã cập nhật màn hình phát.'); }));
fetch('/api/fortunes').then(r => r.json()).then(c => {
  fortuneCatalog = c;
  $('fortuneSample').replaceChildren(...c.items.map(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = `${f.number}. ${f.title}${f.audio ? ` · ${f.audio.duration.toFixed(1)} giây` : ' · Thiếu audio'}`; return o; }));
}).catch(() => feedback('Không tải được danh sách lời xăm.', true));
$('playFortuneSample').onclick = () => attempt(async () => {
  sampleAudio?.pause(); const f = fortuneCatalog?.items.find(f => f.id === $('fortuneSample').value);
  if (!f?.audio) throw new Error('Lời xăm này chưa có file đọc hợp lệ.');
  sampleAudio = new Audio(f.audio.url); sampleAudio.volume = Number($('voiceVolume').value) / 100; await sampleAudio.play();
});
$('stopFortuneSample').onclick = () => sampleAudio?.pause();
addEventListener('pagehide', () => sampleAudio?.pause());
function feedback(message, error = false) { $('feedback').textContent = message; $('feedback').hidden = false; $('feedback').classList.toggle('error', error); clearTimeout(feedbackTimer); feedbackTimer = setTimeout(() => $('feedback').hidden = true, error ? 12000 : 5000); }
async function api(path, data, method = 'POST') {
  const res = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const result = await res.json(); if (!res.ok) throw new Error(result.error || 'Thao tác thất bại.'); return result;
}
async function attempt(fn) { try { return await fn(); } catch (e) { feedback(e.message, true); } }
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => {
  document.querySelectorAll('.tab').forEach(section => section.hidden = section.id !== button.dataset.tab);
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('selected', b === button));
});
$('overlayUrl').value = location.origin + '/overlay';
$('copyUrl').onclick = () => attempt(async () => { await navigator.clipboard.writeText($('overlayUrl').value); feedback('Đã sao chép URL màn hình phát.'); });
document.querySelectorAll('.chart-select-btn').forEach(btn => {
  btn.onclick = () => attempt(async () => {
    const symbol = btn.dataset.symbol;
    await api('config', { ...state.config, chartSymbol: symbol }, 'PUT');
    feedback(`Đã đổi cặp nến stream: ${symbol}`);
  });
});
document.querySelectorAll('.tf-select-btn').forEach(btn => {
  btn.onclick = () => attempt(async () => {
    const tf = btn.dataset.tf;
    await api('config', { ...state.config, chartTimeframe: tf }, 'PUT');
    feedback(`Đã đổi khung nến stream: ${tf}M`);
  });
});
document.querySelectorAll('.chart-mode-btn').forEach(btn => {
  btn.onclick = () => attempt(async () => {
    const chartMode = btn.dataset.chartMode;
    await api('config', { ...state.config, chartMode }, 'PUT');
    feedback(`Đã chuyển kiểu chart: ${btn.textContent.trim()}`);
  });
});
$('connectForm').onsubmit = e => { e.preventDefault(); attempt(async () => { const username = $('username').value.trim().replace(/^@/, ''); if (!/^[\w.]{2,50}$/.test(username)) throw new Error('Nhập @username hợp lệ, không nhập đường link.'); await api('config', { ...state.config, username }, 'PUT'); await api('connect', { username }); feedback('Đang thử kết nối. Xem trạng thái kênh bên dưới.'); }); };
$('disconnect').onclick = () => attempt(() => api('disconnect', {}));
function renderTikTokSessions(sessionState, sourceState) {
  const listEl = $('tiktokSessionList');
  const selectEl = $('tiktokSessionMode');
  const tagEl = $('sessionPoolTag');
  if (!listEl || !selectEl || !tagEl) return;
  const accounts = sessionState?.accounts || [];
  const mode = sessionState?.mode || 'auto';
  const activeCount = accounts.filter(a => a.status === 'active').length;
  tag('sessionPoolTag', accounts.length ? `${activeCount}/${accounts.length} Session sẵn sàng` : 'Chưa có Session', activeCount > 0, accounts.length > 0 && activeCount === 0);

  const makeOpt = (val, label) => { const o = document.createElement('option'); o.value = val; o.textContent = label; return o; };
  selectEl.replaceChildren(
    makeOpt('auto', `🔄 Tự động luân phiên ${accounts.length || 2} nick (Auto-Failover)`),
    ...accounts.map((a, idx) => makeOpt(a.id, `🟢 Nick ${idx + 1}: @${a.username} (${a.ttTargetIdc || 'alisg'})`)),
    makeOpt('none', '⚪ Không dùng Session (Ẩn danh)')
  );
  selectEl.value = [...selectEl.options].some(o => o.value === mode) ? mode : 'auto';

  if (!accounts.length) {
    listEl.innerHTML = '<p class="small muted">Chưa có Session TikTok nào được nạp.</p>';
    return;
  }
  const activeNick = sourceState?.sessionAccount || sessionState?.activeUsername || '';
  listEl.innerHTML = accounts.map((a, idx) => {
    const isCurrent = activeNick === a.username && mode !== 'none';
    const statusBadge = a.status === 'active'
      ? '<span class="tag good" style="font-size:11px;padding:2px 8px">ĐÃ ĐĂNG NHẬP</span>'
      : a.status === 'expired'
        ? '<span class="tag warn" style="font-size:11px;padding:2px 8px">HẾT HẠN</span>'
        : '<span class="tag" style="font-size:11px;padding:2px 8px">CHƯA KIỂM TRA</span>';
    const expDate = a.expiresAt ? new Date(a.expiresAt).toLocaleDateString('vi-VN') : '2027';
    return `<div class="queue-item" style="background:${isCurrent ? 'rgba(16,185,129,0.1)' : 'rgba(255,255,255,0.03)'};border:1px solid ${isCurrent ? 'rgba(52,211,153,0.45)' : 'rgba(255,255,255,0.08)'};padding:8px 10px;border-radius:8px">
      <span class="number">${idx + 1}</span>
      <div class="grow">
        <div class="row wrap" style="gap:6px;align-items:center">
          <strong style="color:#f3d28a">@${escape(a.username)}</strong>
          ${statusBadge}
          ${isCurrent ? '<span class="tag good" style="font-size:11px;padding:2px 6px">ĐANG DÙNG</span>' : ''}
        </div>
        <p class="small muted" style="margin:2px 0 0">UID: ${escape(a.userId || 'N/A')} · Session: <code>${escape(a.sessionIdMasked)}</code> · IDC: <b>${escape(a.ttTargetIdc)}</b> · Hạn: ${escape(expDate)}</p>
      </div>
      <button type="button" class="quiet" data-use-session-channel="${escape(a.username)}" title="Điền @${escape(a.username)} vào ô kết nối kênh">Chọn kênh</button>
    </div>`;
  }).join('');
}
$('tiktokSessionMode')?.addEventListener('change', () => attempt(async () => {
  const mode = $('tiktokSessionMode').value;
  const res = await api('tiktok/sessions/mode', { mode });
  renderTikTokSessions(res.tiktokSessions, state?.source);
  feedback(mode === 'auto' ? 'Đã bật tự động luân phiên Session 2 nick TikTok.' : mode === 'none' ? 'Đã chuyển sang kết nối ẩn danh (không dùng Session).' : `Đã chọn Session @${mode}.`);
}));
$('btnVerifySessions')?.addEventListener('click', () => attempt(async () => {
  const btn = $('btnVerifySessions');
  btn.disabled = true;
  btn.textContent = 'Đang kiểm tra…';
  try {
    const res = await api('tiktok/sessions/verify', {});
    renderTikTokSessions(res.tiktokSessions, state?.source);
    const okCount = (res.results || []).filter(r => r.ok).length;
    feedback(`Đã xác thực trực tiếp với TikTok Passport: ${okCount}/${(res.results || []).length} nick đang đăng nhập tốt!`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔍 Kiểm tra 2 Session';
  }
}));
$('btnImportSessions')?.addEventListener('click', () => attempt(async () => {
  const raw = $('tiktokSessionRawInput')?.value?.trim() || '';
  if (!raw) throw new Error('Vui lòng dán chuỗi Session / Cookie của nick TikTok vào ô nhập.');
  const res = await api('tiktok/sessions/import', { raw });
  $('tiktokSessionRawInput').value = '';
  renderTikTokSessions(res.tiktokSessions, state?.source);
  feedback(`Đã nạp và đăng nhập thành công ${res.importedCount} Session TikTok!`);
}));
$('tiktokSessionList')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-use-session-channel]');
  if (!btn) return;
  $('username').value = btn.dataset.useSessionChannel;
  feedback(`Đã điền @${btn.dataset.useSessionChannel} vào ô Tài khoản TikTok.`);
});
for (const [id, getCommand] of [['pause', () => state.paused ? 'resume' : 'pause'], ['accept', () => state.accepting ? 'stop-accept' : 'accept'], ['skip', () => 'skip']]) $(id).onclick = () => attempt(() => api('control', { command: getCommand() }));
$('clearQueue').onclick = () => { if (confirm('Xóa toàn bộ lượt đang chờ? Lượt đang diễn vẫn tiếp tục.')) attempt(() => api('control', { command: 'clear' })); };
$('queue').onclick = e => { const button = e.target.closest('[data-remove]'); if (button) attempt(() => api('control', { command: 'remove', id: button.dataset.remove })); };
function jobDescription(j) { return `${state.actions[j.action] || j.action}${j.kind === 'gift' ? ` · ${j.giftName} ×${j.quantity}` : ''}${j.simulated ? ' · Thử' : ''}`; }
function tag(id, text, good = false, warn = false) { $(id).textContent = text; $(id).className = 'tag' + (good ? ' good' : warn ? ' warn' : ''); }
function render(s) {
  state = s;
  $('runtimeWarning').hidden = s.runtimeRevision === RUNTIME_REVISION;
  const lastLike = s.participation?.lastLike;
  const likeStatuses = { queued: 'đã vào Xóm Trade', 'like-progress': 'đang cộng tim', cooldown: 'đang chờ hết 30 giây', 'already-queued': 'đã có lượt chờ', 'invalid-like': 'gói tim thiếu số lượng/định danh', 'not-accepting': 'đang dừng nhận lượt', full: 'hàng đợi đã đầy', duplicate: 'gói tim trùng', ignored: 'lượt từ tim đang tắt', effect: 'chỉ phát hiệu ứng' };
  $('likeStatus').textContent = lastLike ? `Tim thật đã nhận: ${num(s.participation.receivedLikes)} · ${lastLike.nickname}: +${lastLike.count} tim, ${lastLike.joined ? 1 : lastLike.progress}/1 · ${likeStatuses[lastLike.status] || lastLike.status}${lastLike.seatStatus === 'seated' ? ' · Đã kéo ghế ngồi' : lastLike.seatStatus === 'rotating' ? ' · Đã vào Xóm Trade, luân phiên hiển thị' : ''}` : 'Chưa nhận gói tim thật trong phiên này. Tim mô phỏng không tính vào đây.';
  if (initialized) { renderMusicOrders(); renderShow(); }
  const musicKey = `${s.config.musicMode}|${(s.config.musicGenres || []).join(',')}`;
  if (initialized && musicKey !== lastMusicKey) renderMusicMode();
  lastMusicKey = musicKey;
  if (!initialized) { initialized = true; $('username').value = s.config.username; draftRules = structuredClone(s.config.rules.filter(r => r.type === 'comment')); renderRules(); fillSettings(); }
  $('boardVisible').checked = s.config.showRitualBoard; $('topVisible').checked = s.config.showLeaderboard;
  if ($('tugVisible')) $('tugVisible').checked = s.config.showTugArena !== false;
  renderAutoFeatures(s.config.autoFeatures);
  $('fortuneAudioStatus').textContent = `${s.fortuneAudio.ready}/${s.fortuneAudio.total} lời xăm có audio · ${s.fortuneAudio.voice}${s.fortuneAudio.missing.length ? ' · Thiếu: ' + s.fortuneAudio.missing.join(', ') : ' · Sẵn sàng phát local'}`;
  $('fortuneAudioStatus').classList.toggle('error', s.fortuneAudio.ready !== s.fortuneAudio.total);
  if (!$('tierSummary').children.length) $('tierSummary').innerHTML = s.config.giftTiers.map((t, i) => `<span><b>${t.min}${i === 6 ? '+' : ''} xu</b> ${escape(t.label)}</span>`).join('');
  const curSymbol = s.config.chartSymbol || 'FX:EURUSD';
  const curTf = s.config.chartTimeframe || '15';
  const curMode = s.config.chartMode || 'mt5-dark';
  const sMap = { 'FX:EURUSD': 'EUR/USD', 'FX:GBPUSD': 'GBP/USD', 'FX:USDJPY': 'USD/JPY', 'OANDA:XAUUSD': 'Vàng (XAU/USD)' };
  const mMap = { 'mt5-dark': 'MT5 Tối', 'mt5-classic': 'MT5 Cổ Điển', 'obs-transparent': 'OBS Trong Suốt', tradingview: 'TradingView' };
  if ($('activeChartTag')) $('activeChartTag').textContent = `${sMap[curSymbol] || curSymbol} (${curTf}M) · ${mMap[curMode] || curMode}`;
  document.querySelectorAll('.chart-select-btn').forEach(btn => {
    btn.classList.toggle('primary', btn.dataset.symbol === curSymbol);
  });
  document.querySelectorAll('.tf-select-btn').forEach(btn => {
    btn.classList.toggle('primary', btn.dataset.tf === curTf);
  });
  document.querySelectorAll('.chart-mode-btn').forEach(btn => {
    btn.classList.toggle('primary', btn.dataset.chartMode === curMode);
  });
  const connected = s.source.status === 'connected';
  const sourceLabels = { disconnected: 'Chưa kết nối', connecting: 'Đang kết nối…', retrying: 'Đang thử lại…', connected: 'Đã kết nối', error: 'Kết nối lỗi' };
  tag('sourceStatus', sourceLabels[s.source.status] || 'Chưa kết nối', connected, s.source.status === 'retrying');
  tag('modeTag', connected ? `LIVE @${s.source.username}` : 'Chưa kết nối TikTok', connected);
  const viaSession = s.source.sessionAccount ? ` · Session @${s.source.sessionAccount} (${s.source.sessionIdc || 'alisg'})` : '';
  $('sourceError').textContent = s.source.error || (connected ? `Phòng ${s.source.roomId}${viaSession}. Tool đang nhận sự kiện; OBS quản lý phát sóng riêng.` : `Chỉ kết nối khi kênh đang phát LIVE. Tool không tự bắt đầu phát sóng.${viaSession}`);
  renderTikTokSessions(s.tiktokSessions, s.source);
  tag('rendererStatus', s.renderer ? `Đã mở · ${s.clients} màn hình` : 'Chưa mở', !!s.renderer);
  $('audioStatus').textContent = s.audioReady ? 'Âm thanh đã sẵn sàng' : 'Mở “Bật tiếng” trong màn hình phát';
  tag('playStatus', s.paused ? 'Đang tạm dừng' : !s.renderer ? 'Chờ màn hình phát' : s.current ? 'Đang diễn' : 'Đang chờ', !!s.current, s.paused);
  $('pause').textContent = s.paused ? 'Tiếp tục lấy lượt' : 'Tạm dừng lấy lượt';
  $('accept').textContent = s.accepting ? 'Dừng nhận lượt' : 'Bật nhận lượt';
  $('skip').disabled = !s.current;
  $('current').classList.toggle('empty', !s.current);
  $('current').innerHTML = s.current ? `<strong>${escape(s.current.nickname)}</strong><span>${escape(jobDescription(s.current))}</span>` : 'Chưa có lượt. Thử một quà trong mục Thiết lập & chạy thử.';
  $('queueCount').textContent = s.queue.length;
  $('queue').innerHTML = s.queue.length ? s.queue.map((j, i) => `<div class="queue-item"><span class="number">${i + 1}</span><div class="grow"><strong>${escape(j.nickname)}</strong><p class="small muted">${escape(jobDescription(j))}</p></div><span class="tag">Ưu tiên ${j.priority}</span><button class="quiet" data-remove="${j.id}" aria-label="Xóa lượt ${escape(j.nickname)}">Xóa</button></div>`).join('') : '<p class="empty">Hàng chờ đang trống.</p>';
  $('giftTotal').textContent = num(s.stats.totalGifts); $('coinTotal').textContent = num(s.stats.totalCoins);
  $('hallStatus').textContent = `${s.hall?.totalParticipants || 0} người đã vào Xóm Trade · ${s.hall?.seats?.filter(Boolean).length || 0} đang hiện · Top 4 cố định · Nhóm ${s.hall?.rotationPage || 1}/${s.hall?.rotationPages || 1}${s.hall?.mode==='demo'?' · MÔ PHỎNG':''}`;
  $('leaderboard').innerHTML = (s.hall?.leaderboard || []).map((u, i) => `<div class="queue-item"><span class="number">${i + 1}</span><span class="grow">${escape(u.name)}</span><span>${num(u.coins)} xu</span></div>`).join('') || '<p class="small muted">Chưa có đóng góp quà. Mọi tim, bình luận và tương tác đều vào Xóm Trade. Top 4 quà giữ hàng đầu; những người khác luân phiên hiện.</p>';
  if (!$('simRitual').options.length) $('simRitual').innerHTML = Object.entries(s.actions).map(([id, label]) => `<option value="${id}">${escape(label)}</option>`).join('');
  $('logs').innerHTML = s.logs.length ? s.logs.map(l => `<div class="log ${l.level}"><time>${new Date(l.time).toLocaleTimeString('vi-VN')}</time> · ${escape(l.message)}</div>`).join('') : '<p>Chưa có thông báo.</p>';
  const statuses = { completed: 'Hoàn tất', skipped: 'Đã bỏ qua', timeout: 'Hết thời gian dự phòng', interrupted: 'Gián đoạn màn hình' };
  $('history').innerHTML = s.history.map(j => `<div class="log">${escape(j.nickname)} · ${escape(statuses[j.status] || j.status)}${j.simulated ? ' · Thử' : ''}</div>`).join('') || '<p>Chưa có lượt đã chạy.</p>';
}
function actionOptions(selected, gift) { return Object.entries({ ...state.actions, ...(gift ? { auto: 'Theo giá trị quà' } : {}) }).map(([id, label]) => `<option value="${id}" ${id === selected ? 'selected' : ''}>${label}</option>`).join(''); }
function renderRules() {
  $('ruleEditor').innerHTML = draftRules.map((r, i) => `<div class="rule" data-index="${i}"><label class="check"><input type="checkbox" data-field="enabled" ${r.enabled ? 'checked' : ''}> Bật</label><span class="small muted">Bình luận</span><label>Từ khóa<input data-field="match" value="${escape(r.match)}" maxlength="300"></label><label>Hành động<select data-field="action">${actionOptions(r.action, false)}</select></label><label>Ưu tiên<input type="number" min="0" max="100" data-field="priority" value="${r.priority}"></label><div class="rule-tools"><button data-rule="up" ${i === 0 ? 'disabled' : ''}>Lên</button><button data-rule="down" ${i === draftRules.length - 1 ? 'disabled' : ''}>Xuống</button><button data-rule="delete" class="danger">Xóa luật</button></div></div>`).join('');
}
$('ruleEditor').oninput = e => { const row = e.target.closest('[data-index]'); if (!row || !e.target.dataset.field) return; const key = e.target.dataset.field; const r = draftRules[Number(row.dataset.index)]; r[key] = key === 'enabled' ? e.target.checked : key === 'priority' ? Number(e.target.value) : e.target.value; if (key === 'type') { if (r.action === 'auto') r.action = 'incense'; renderRules(); } };
$('ruleEditor').onclick = e => { const b = e.target.closest('[data-rule]'); if (!b) return; const i = Number(b.closest('[data-index]').dataset.index); if (b.dataset.rule === 'delete') draftRules.splice(i, 1); else { const j = i + (b.dataset.rule === 'up' ? -1 : 1); [draftRules[i], draftRules[j]] = [draftRules[j], draftRules[i]]; } renderRules(); };
$('addRule').onclick = () => { draftRules.push({ id: crypto.randomUUID(), type: 'comment', enabled: true, match: '', action: 'incense', priority: 0 }); renderRules(); };
$('saveRules').onclick = () => attempt(async () => { await api('config', { ...state.config, rules: draftRules }, 'PUT'); feedback('Đã lưu luật. Các lượt đã xếp giữ hành động cũ.'); });
function showAudioPercent(key) { $(key + 'Value').value = $(key).value + '%'; if (key === 'musicVolume') $('musicPercent').value = $(key).value; }
function fillSettings() { renderMusicOptions(); renderMusicMode(); renderMusicOrders(); renderShow(); for (const key of ['sceneTitle', 'musicFile', 'queueLimit', 'commentCooldownSec']) $(key).value = state.config[key] ?? ''; for (const key of ['volume','musicVolume','voiceVolume']) { $(key).value = Math.round(state.config[key] * 100); showAudioPercent(key); } for (const kind of ['like', 'follow', 'share']) $('social-' + kind).checked = state.config.social[kind]; $('voiceEnabled').checked = state.config.voiceEnabled; $('likesEnabled').checked = state.config.participation.likesEnabled; }
for (const key of ['volume','musicVolume','voiceVolume']) {
  $(key).oninput = () => showAudioPercent(key);
  $(key).onchange = () => attempt(async () => { await api('config', { ...state.config, [key]: Number($(key).value) / 100 }, 'PUT'); feedback(`Đã đặt ${key === 'musicVolume' ? 'nhạc' : key === 'voiceVolume' ? 'giọng đọc' : 'hiệu ứng'} ${$(key).value}%.`); });
}
$('musicPercent').onchange = () => {
  const value = Number($('musicPercent').value);
  if (!$('musicPercent').value || !Number.isInteger(value) || value < 0 || value > 100) { feedback('Âm lượng nhạc từ 0 đến 100%.', true); $('musicPercent').value = $('musicVolume').value; return; }
  $('musicVolume').value = value; showAudioPercent('musicVolume'); $('musicVolume').onchange();
};
$('settingsForm').onsubmit = e => { e.preventDefault(); attempt(async () => { const c = structuredClone(state.config); for (const key of ['sceneTitle', 'musicFile', 'queueLimit', 'commentCooldownSec']) c[key] = $(key).value; for (const key of ['volume','musicVolume','voiceVolume']) c[key] = Number($(key).value) / 100; for (const kind of ['like', 'follow', 'share']) c.social[kind] = $('social-' + kind).checked; c.voiceEnabled = $('voiceEnabled').checked; c.participation.likesEnabled = $('likesEnabled').checked; await api('config', c, 'PUT'); feedback('Đã lưu thiết lập trên máy.'); }); };
const results = { queued: 'Đã thêm lượt thử vào hàng chờ.', cooldown: 'Đang trong thời gian chống spam.', 'already-queued': 'Người này đã có lượt miễn phí chờ.', 'no-rule': 'Không có luật đang bật phù hợp.', full: 'Hàng chờ đã đầy.', 'not-accepting': 'Đang dừng nhận lượt mới.', ignored: 'Hiệu ứng này đang tắt trong thiết lập.', effect: 'Đã gửi hiệu ứng ngắn.', 'like-progress': 'Đã ghi nhận tương tác.', 'unknown-value': 'Chưa biết giá trị xu, không tạo nghi thức.', 'invalid-like': 'Sự kiện thiếu số tim hoặc định danh người gửi.' };
document.querySelectorAll('[data-sim]').forEach(b => b.onclick = () => attempt(async () => { const r = await api('simulate', { scenario: b.dataset.sim, coins: Number(b.dataset.coins), likeCount: Number(b.dataset.likes || 5), action: $('simRitual').value, nickname: $('simName').value, userId: 'sim:' + $('simName').value, comment: $('simComment').value }); feedback(r.seatStatus === 'seated' ? 'Đã vào Xóm Trade mô phỏng. Lượt tiếp sức được xử lý theo hàng chờ.' : r.seatStatus === 'rotating' ? 'Đã vào Xóm Trade. Thành viên sẽ luân phiên hiện ở các hàng dưới.' : r.status === 'hall-demo' ? 'Đang thử 100 người và top 4 quà. Các nhóm đổi mỗi 10 giây; bấm Thoát top mẫu để quay lại dữ liệu thật.' : results[r.status] || 'Đã gửi các tương tác thử.'); }));
$('liveHall').onclick = () => attempt(() => api('control', { command: 'hall-live' }));

// Viral V2 Control Handlers
$('btnAdminThapNhang')?.addEventListener('click', () => attempt(async () => {
  await api('action', { roomId: 'general', userId: 'host_trader', actionId: 'incense' });
  await api('simulate', { scenario: 'gift', coins: 3, nickname: 'Host', comment: 'cầu nến xanh' });
  feedback('🕯️ ĐÃ THẮP NHANG GỒNG LỆNH: Nhân vật đang dâng hương trên bàn thờ (+15 lực Bò)!');
}));

$('btnAdminXinXam')?.addEventListener('click', () => attempt(async () => {
  await api('action', { roomId: 'general', userId: 'host_trader', actionId: 'fortune' });
  await api('simulate', { scenario: 'rose', coins: 1, nickname: 'Host' });
  feedback('🥠 ĐÃ BÓI QUẺ NẾN: Nhân vật đang lắc ống xăm & đọc sấm truyền!');
}));

$('btnAdminChuong')?.addEventListener('click', () => attempt(async () => {
  await api('action', { roomId: 'general', userId: 'host_trader', actionId: 'bell' });
  await api('simulate', { scenario: 'gift', coins: 100, nickname: 'Host' });
  feedback('🔔 ĐÃ GÕ CHUÔNG TỈNH TÂM: Chuông ngân 3 hồi cảnh tỉnh!');
}));

$('btnAdminTugStart')?.addEventListener('click', () => attempt(async () => {
  const res = await api('tug/start', { durationSec: 90 });
  feedback(`Đã bắt đầu hiệp kéo co ${res.durationSec}s.`);
}));

$('btnAdminTugReset')?.addEventListener('click', () => attempt(async () => {
  await api('viral/tug/control', { command: 'reset' });
  feedback('Đã reset hiệp kéo co về tâm 0%.');
}));

$('btnAdminTugBull50')?.addEventListener('click', () => attempt(async () => {
  await api('viral/tug/action', { side: 'bull', power: 50, nickname: 'Host (Bò Xanh)' });
  feedback('Đã tiếp +50 lực cho phe Bò Xanh.');
}));

$('btnAdminTugBear50')?.addEventListener('click', () => attempt(async () => {
  await api('viral/tug/action', { side: 'bear', power: 50, nickname: 'Host (Gấu Đỏ)' });
  feedback('Đã tiếp +50 lực cho phe Gấu Đỏ.');
}));

$('btnAdminWheelSpin')?.addEventListener('click', () => attempt(async () => {
  const res = await api('wheel/spin', { nickname: 'Host Admin' });
  if ($('adminWheelResult')) {
    $('adminWheelResult').textContent = `Kết quả: ${res.title} (${res.pointsAwarded >= 0 ? '+' : ''}${res.pointsAwarded} pts)`;
  }
  feedback(`Vòng Xoay: ${res.title} - "${res.quote}"`);
}));

$('btnAdminSirenTrigger')?.addEventListener('click', () => attempt(async () => {
  await api('siren/trigger', { durationMs: 15000, headline: '🚨 [BÁO ĐỘNG ĐỎ CẤP 12] CÁ MẬP QUÉT THANH KHOẢN HAI ĐẦU!' });
  feedback('ĐÃ KÍCH HOẠT CÒI BÁO ĐỘNG QUÉT THANH KHOẢN KHẨN CẤP (15s)!');
}));

$('btnAdminBroadcastNews')?.addEventListener('click', () => attempt(async () => {
  const headline = $('adminNewsInput')?.value?.trim() || null;
  const traderName = $('adminTraderName')?.value?.trim() || null;
  const res = await api('viral/news/flash', { headline, traderName, durationMs: 6000 });
  if ($('adminNewsInput')) $('adminNewsInput').value = '';
  feedback(`Đã phát bản tin: ${res.headline}`);
}));

$('btnAdminComedy')?.addEventListener('click', () => attempt(async () => {
  const scenario = $('adminComedyScenario')?.value || undefined;
  await api('viral/comedy/trigger', { scenario });
  feedback('🎬 Tiểu phẩm hài Xóm Trade đang diễn trên màn hình phát.');
}));

$('btnAdminLegend')?.addEventListener('click', () => attempt(async () => {
  await api('viral/legend/proclaim', {});
  feedback('🏛️ Đã mời huyền thoại trader lên phát biểu.');
}));

$('btnAdminBut')?.addEventListener('click', () => attempt(async () => {
  const res = await api('viral/but/trigger', {});
  const msg = `🧙 Ông Bụt: "${res.text}"`;
  feedback(msg);
  if ($('adminButFeedback')) $('adminButFeedback').textContent = msg;
}));

$('btnAdminSettleDuel')?.addEventListener('click', () => attempt(async () => {
  const res = await api('engagement/duel/settle', { forceOutcome: Math.random() < 0.5 ? 'green' : 'red' });
  feedback(`🏆 Đã chốt Kèo Nến #${res.result?.roundNumber || ''}: ${res.result?.outcome?.toUpperCase() || ''}`);
}));

$('btnAdminPulseSpike')?.addEventListener('click', () => attempt(async () => {
  const kind = Math.random() < 0.5 ? 'spike-up' : 'drop-down';
  await api('engagement/pulse/trigger', { kind });
  feedback(kind === 'spike-up' ? '🚀 Đã phát phản ứng Vàng tăng mạnh!' : '📉 Đã phát phản ứng Vàng tụt mạnh!');
}));

$('btnAdminHeartsBurst')?.addEventListener('click', () => attempt(async () => {
  const res = await api('engagement/hearts/burst', {});
  feedback(`💖 Đã kích hoạt bùng nổ Mốc ${res.milestone?.milestone || 100} tim cộng đồng!`);
}));

function renderAutoFeatures(autoFeatures = {}) {
  const grid = $('autoFeatureGrid');
  if (!grid) return;
  if (!grid.children.length) {
    grid.innerHTML = AUTO_FEATURE_META.map(({ key, label }) => `
      <label class="auto-feature-item" data-auto-card="${escape(key)}">
        <span class="grow">${escape(label)}</span>
        <span class="auto-feature-state" data-auto-state="${escape(key)}">BẬT</span>
        <input type="checkbox" data-auto-feature="${escape(key)}" checked>
      </label>
    `).join('');
  }
  let enabledCount = 0;
  for (const { key } of AUTO_FEATURE_META) {
    const on = autoFeatures?.[key] !== false;
    if (on) enabledCount++;
    const cb = grid.querySelector(`[data-auto-feature="${key}"]`);
    const card = grid.querySelector(`[data-auto-card="${key}"]`);
    const tagEl = grid.querySelector(`[data-auto-state="${key}"]`);
    if (cb && cb.checked !== on) cb.checked = on;
    if (card) card.classList.toggle('off', !on);
    if (tagEl) tagEl.textContent = on ? 'BẬT' : 'TẮT';
  }
  const note = $('autoFeatureFeedback');
  if (note && !note.dataset.custom) {
    note.textContent = `Đang bật tự động ${enabledCount}/${AUTO_FEATURE_META.length} chức năng (chức năng tắt vẫn bấm tay bình thường).`;
  }
}

async function saveAutoFeatures(nextAuto, msg) {
  await api('config', { ...state.config, autoFeatures: nextAuto }, 'PUT');
  feedback(msg);
  const note = $('autoFeatureFeedback');
  if (note) {
    note.dataset.custom = '1';
    note.textContent = msg;
    clearTimeout(note._t);
    note._t = setTimeout(() => { delete note.dataset.custom; renderAutoFeatures(nextAuto); }, 4000);
  }
}

$('autoFeatureGrid')?.addEventListener('change', e => {
  const cb = e.target.closest('[data-auto-feature]');
  if (!cb || !state?.config) return;
  const key = cb.dataset.autoFeature;
  const meta = AUTO_FEATURE_META.find(m => m.key === key);
  const nextAuto = { ...(state.config.autoFeatures || {}), [key]: cb.checked };
  renderAutoFeatures(nextAuto);
  attempt(() => saveAutoFeatures(
    nextAuto,
    `${meta?.label || key}: ${cb.checked ? 'ĐÃ BẬT tự động chạy nền' : 'ĐÃ TẮT tự động (vẫn chạy khi bấm nút)'}.`
  ));
});

$('btnAutoAllOn')?.addEventListener('click', () => state?.config && attempt(async () => {
  const nextAuto = Object.fromEntries(AUTO_FEATURE_KEYS.map(k => [k, true]));
  renderAutoFeatures(nextAuto);
  await saveAutoFeatures(nextAuto, '✅ Đã BẬT tự động tất cả chức năng chạy nền.');
}));

$('btnAutoAllOff')?.addEventListener('click', () => state?.config && attempt(async () => {
  const nextAuto = Object.fromEntries(AUTO_FEATURE_KEYS.map(k => [k, false]));
  renderAutoFeatures(nextAuto);
  await saveAutoFeatures(nextAuto, '⏸️ Đã TẮT tất cả chức năng tự động chạy nền (chỉ chạy khi bạn bấm nút).');
}));

function renderAdminTug(tug) {
  if (!tug) return;
  const bullPower = Math.round(tug.bullPower || 0);
  const bearPower = Math.round(tug.bearPower || 0);
  const timeLeft = Math.max(0, Math.round(tug.timeLeftSec || 0));
  const ropePos = Number(tug.ropePosition || 0);

  if ($('adminBullPower')) $('adminBullPower').textContent = `${bullPower.toLocaleString('vi-VN')} kg`;
  if ($('adminBearPower')) $('adminBearPower').textContent = `${bearPower.toLocaleString('vi-VN')} kg`;
  if ($('adminTugTime')) $('adminTugTime').textContent = `${timeLeft}s`;
  if ($('adminRopePos')) $('adminRopePos').textContent = `${ropePos > 0 ? '+' : ''}${ropePos}%`;

  if ($('adminTugBar')) {
    const leftPct = Math.max(5, Math.min(95, 50 + (ropePos / 100) * 45));
    $('adminTugBar').style.left = `${leftPct}%`;
  }

  if ($('viralRoundTag')) {
    if (tug.status === 'active') {
      $('viralRoundTag').textContent = `Kéo co: Đang đấu (${timeLeft}s)`;
      $('viralRoundTag').className = 'tag good';
    } else if (tug.status === 'finished') {
      $('viralRoundTag').textContent = 'Kéo co: Đã kết thúc';
      $('viralRoundTag').className = 'tag warn';
    } else {
      $('viralRoundTag').textContent = 'Kéo co: Chờ hiệp mới';
      $('viralRoundTag').className = 'tag';
    }
  }
}

async function connect() {
  const ws = new WebSocket(await resolveWsUrl('/ws?role=admin'));
  ws.onopen = () => { $('serverState').textContent = 'Đã kết nối tool'; };
  ws.onmessage = e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'state') render(msg.data);
      if (msg.type === 'audio' && msg.data.id === state?.renderer) {
        $('audioStatus').textContent = msg.data.enabled ? 'Âm thanh đã sẵn sàng' : 'Âm thanh chưa bật';
      }
      if (msg.type === 'tug_state_broadcast') renderAdminTug(msg.data);
      if (msg.type === 'tug_result_broadcast') {
        const winner = msg.data.winner;
        feedback(`Kéo co kết thúc: ${winner === 'bull' ? 'BÒ THẮNG' : winner === 'bear' ? 'GẤU THẮNG' : 'HÒA'}!`);
        if ($('viralRoundTag')) {
          $('viralRoundTag').textContent = `Kéo co: ${winner.toUpperCase()} THẮNG`;
          $('viralRoundTag').className = 'tag ' + (winner === 'bull' ? 'good' : 'warn');
        }
      }
      if (msg.type === 'wheel_result_broadcast') {
        if ($('adminWheelResult')) {
          $('adminWheelResult').textContent = `${msg.data.nickname}: ${msg.data.title} (${msg.data.pointsAwarded >= 0 ? '+' : ''}${msg.data.pointsAwarded} pts)`;
        }
      }
      if (msg.type === 'siren_alert_broadcast') {
        if ($('adminSirenStatus')) {
          $('adminSirenStatus').textContent = 'BÁO ĐỘNG ĐỎ ĐANG HÚ';
          $('adminSirenStatus').className = 'tag warn';
        }
      }
      if (msg.type === 'siren_resolved_broadcast') {
        if ($('adminSirenStatus')) {
          $('adminSirenStatus').textContent = 'Bình thường';
          $('adminSirenStatus').className = 'tag good';
        }
      }
      if (msg.type === 'viral_state') {
        if (msg.data?.tug) renderAdminTug(msg.data.tug);
        if (msg.data?.siren && $('adminSirenStatus')) {
          $('adminSirenStatus').textContent = msg.data.siren.active ? 'BÁO ĐỘNG ĐỎ ĐANG HÚ' : 'Bình thường';
          $('adminSirenStatus').className = 'tag ' + (msg.data.siren.active ? 'warn' : 'good');
        }
      }
    } catch {}
  };
  ws.onclose = () => { $('serverState').textContent = 'Mất kết nối · đang thử lại'; setTimeout(connect, 2000); };
}
connect();
