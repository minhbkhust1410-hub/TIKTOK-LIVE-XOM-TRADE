// Phát bài show ca nhạc từ YouTube bằng trình phát nhúng chính thức (IFrame
// Player API).  Không tải file.  Theo điều khoản YouTube, khung phát phải hiện
// ra, không nhỏ hơn 200×200 và không bị che, nên khung được giữ gọn ở góc phố.
let apiPromise = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT); };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => { apiPromise = null; reject(new Error('Không tải được trình phát YouTube.')); };
    document.head.append(script);
  });
  return apiPromise;
}

export function createYoutubePlayer(parent) {
  const box = document.createElement('div');
  box.className = 'yt-show-box';
  box.hidden = true;
  const frame = document.createElement('div');
  frame.id = 'ytShowPlayer';
  const caption = document.createElement('div');
  caption.className = 'yt-show-caption';
  box.append(frame, caption);
  parent.append(box);

  let player = null;
  let ready = null;
  let current = null; // { videoId, onEnded, volume, fade }
  let fadeTimer = null;

  function ensurePlayer() {
    if (ready) return ready;
    ready = loadApi().then(YT => new Promise(resolve => {
      player = new YT.Player(frame, {
        width: 200, height: 200,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3 },
        events: {
          onReady: () => resolve(player),
          onStateChange: e => {
            if (e.data === YT.PlayerState.ENDED && current) { const c = current; current = null; c.onEnded?.('ended'); }
          },
          // 2/5/100/101/150: link hỏng, bị gỡ, hoặc chủ kênh chặn nhúng → bỏ qua bài.
          onError: () => { if (current) { const c = current; current = null; c.onEnded?.('error'); } }
        }
      });
    }));
    ready.catch(() => { ready = null; });
    return ready;
  }

  function setVolume(v) {
    try { player?.setVolume(Math.round(Math.max(0, Math.min(1, v)) * 100)); } catch {}
  }

  return {
    get videoId() { return current?.videoId || ''; },
    async play(song, { volume = .8, onEnded = () => {}, label = '' } = {}) {
      current = { videoId: song.videoId, onEnded, volume };
      caption.textContent = label || song.title;
      box.hidden = false;
      try {
        const p = await ensurePlayer();
        if (current?.videoId !== song.videoId) return;
        // Vào bài nhẹ nhàng: âm lượng tăng dần trong 1,5 giây.
        let level = 0;
        setVolume(0);
        p.loadVideoById({ videoId: song.videoId });
        clearInterval(fadeTimer);
        fadeTimer = setInterval(() => {
          level = Math.min(1, level + 1 / 15);
          setVolume(volume * level * (current?.duck ?? 1));
          if (level >= 1) clearInterval(fadeTimer);
        }, 100);
      } catch {
        const c = current; current = null;
        c?.onEnded?.('error');
      }
    },
    duck(multiplier) {
      if (!current) return;
      current.duck = multiplier;
      setVolume(current.volume * multiplier);
    },
    stop() {
      current = null;
      clearInterval(fadeTimer);
      try { player?.stopVideo(); } catch {}
      box.hidden = true;
    }
  };
}
