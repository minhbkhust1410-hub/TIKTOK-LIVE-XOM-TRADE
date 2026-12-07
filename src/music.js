import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMusicFile, musicURL } from '../public/js/music-files.js';
import { MUSIC_GENRE_IDS, MUSIC_GENRES } from '../public/js/music-player.js';

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export function listMusic({ assetsDir = path.join(projectRoot,'public','assets'), metadataPath = path.join(projectRoot,'config','music.json') } = {}) {
  let metadata = [];
  try { const value = JSON.parse(fs.readFileSync(metadataPath,'utf8')); if (Array.isArray(value)) metadata = value; } catch {}
  const names = new Set();
  const scan = (dir, prefix = '') => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const file = prefix + entry.name;
      if (entry.isFile() && isMusicFile(file)) names.add(file);
    }
  };
  scan(assetsDir); scan(path.join(assetsDir,'music'),'music/');
  const order = new Map(metadata.map((m,i) => [m.file,i]));
  const meta = file => metadata.find(m => m.file === file) || {};
  const field = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const tracks = [...names].sort((a,b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999) || a.localeCompare(b,'vi')).map(file => {
    const m = meta(file);
    const label = field(m.title, 120);
    let size = null;
    try { size = fs.statSync(path.join(assetsDir, file)).size; } catch {}
    return {
      file,
      title: label || file.replace(/^music\//,'').replace(/\.[^.]+$/,'').replace(/[_-]+/g,' '),
      url: musicURL(file),
      genre: MUSIC_GENRE_IDS.includes(m.genre) ? m.genre : 'khac',
      artist: field(m.artist, 80),
      license: field(m.license, 60),
      source: field(m.source, 200),
      size
    };
  });
  return { tracks, genres: MUSIC_GENRES, folder: 'public/assets/music' };
}
