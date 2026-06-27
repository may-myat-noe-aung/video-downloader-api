// backend/downloaders/youtube.js
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFilePromise = promisify(execFile);
const { withTimeout } = require('../utils/processTimeout');
const config = require('../config');

function pickFormat(info, requested) {
  if (!info || !Array.isArray(info.formats)) return null;
  const formats = info.formats.filter(f => f && f.url);
  if (requested && requested !== 'best' && requested !== 'bestaudio' && requested !== 'worst') {
    const byId = formats.find(f => f.format_id === requested || f.format === requested);
    if (byId) return { formatId: byId.format_id, ext: byId.ext || 'mp4', filesize: byId.filesize || byId.filesize_approx };
  }
  if (!requested || requested === 'best') {
    const best = formats.filter(f => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
      .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
    if (best) return { formatId: best.format_id, ext: best.ext || 'mp4', filesize: best.filesize || best.filesize_approx };
  }
  if (requested === 'bestaudio') {
    const bestAudio = formats.filter(f => f.vcodec === 'none' && f.acodec && f.acodec !== 'none')
      .sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];
    if (bestAudio) return { formatId: bestAudio.format_id, ext: bestAudio.ext || 'm4a', filesize: bestAudio.filesize || bestAudio.filesize_approx };
  }
  if (requested === 'worst') {
    const worst = formats.filter(f => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
      .sort((a, b) => (a.filesize || a.filesize_approx || 0) - (b.filesize || b.filesize_approx || 0))[0];
    if (worst) return { formatId: worst.format_id, ext: worst.ext || 'mp4', filesize: worst.filesize || worst.filesize_approx };
  }
  const anyBest = formats.find(f => f.format_id === 'best');
  if (anyBest) return { formatId: anyBest.format_id, ext: anyBest.ext || 'mp4', filesize: anyBest.filesize || anyBest.filesize_approx };
  const fallback = formats.filter(f => f.vcodec && f.vcodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (fallback) return { formatId: fallback.format_id, ext: fallback.ext || 'mp4', filesize: fallback.filesize || fallback.filesize_approx };
  return null;
}

function extToContentType(ext) {
  if (!ext) return 'application/octet-stream';
  const e = ext.toLowerCase();
  if (e === 'mp4' || e === 'm4v') return 'video/mp4';
  if (e === 'm4a') return 'audio/mp4';
  if (e === 'webm') return 'video/webm';
  if (e === 'mp3') return 'audio/mpeg';
  if (e === 'aac') return 'audio/aac';
  if (e === 'ogg' || e === 'ogv') return 'video/ogg';
  return 'application/octet-stream';
}

function makeAsciiFallbackFilename(name) {
  if (!name) return 'download';
  let s = String(name).normalize('NFKD').trim();
  s = s.replace(/[\u0000-\u001F\u007F]/g, '');
  s = s.replace(/["\\]/g, '_');
  s = s.replace(/[\/\?\*\:\|<>]/g, '_');
  s = s.replace(/[^\x20-\x7E]/g, '_');
  if (!s) return 'download';
  return s.slice(0, 200);
}

function encodeRFC5987ValueChars(str) {
  return encodeURIComponent(str)
    .replace(/['()]/g, escape)
    .replace(/\*/g, '%2A')
    .replace(/%(?:7C|60|5E)/g, unescape);
}

async function runYtdlp(args = []) {
  const bin = config.ytdlpPath || 'yt-dlp';
  const opts = { maxBuffer: 50 * 1024 * 1024 };
  try {
    const { stdout, stderr } = await execFilePromise(bin, args, opts);
    return { stdout, stderr };
  } catch (err) {
    err._stderr = err.stderr || '';
    throw err;
  }
}

module.exports = {
  name: 'youtube',

  validate: (url) => {
    const re = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)[\w-]{4,}/i;
    return re.test(url);
  },

  getInfo: async (url) => {
    const args = ['--dump-single-json', '--no-warnings', '--no-call-home', '--prefer-free-formats', '--youtube-skip-dash-manifest', '--no-check-certificate', url];
    const { stdout } = await runYtdlp(args);
    try { return JSON.parse(stdout); } catch (e) { throw new Error('yt-dlp JSON parse error: ' + e.message); }
  },

  getDirectUrl: async (url, format) => {
    const args = ['--get-url', '--no-warnings', '--no-call-home', '--no-check-certificate'];
    if (format) args.push('-f', String(format));
    args.push(url);
    const { stdout } = await runYtdlp(args);
    return (stdout || '').toString().trim();
  },

stream: async (url, format, res, opts = {}) => {

  // metadata already fetched in server.js
  const info = opts.info;

  if (!info) {
    console.error('stream() called without metadata');

    if (!res.headersSent) {
      return res.status(500).json({
        error: 'Metadata missing'
      });
    }

    return res.end();
  }

    const pick = pickFormat(info, format || 'best');
    if (!pick) {
      if (!res.headersSent) return res.status(400).json({ error: 'No suitable format found' });
      return res.end();
    }
    const { formatId, ext, filesize } = pick;

    const rawTitle = info && (info.title || info.fulltitle) ? String(info.title || info.fulltitle) : 'download';
    const asciiFilename = makeAsciiFallbackFilename(rawTitle) + '.' + (ext || 'mp4');
    const utf8Filename = rawTitle + '.' + (ext || 'mp4');

    if (!res.headersSent) {
      const contentType = extToContentType(ext);
      try { res.setHeader('Content-Type', contentType); } catch (e) {}
      if (filesize && Number.isFinite(filesize)) {
        try { res.setHeader('Content-Length', String(filesize)); } catch (e) {}
      }

      try {
        const encoded = encodeRFC5987ValueChars(utf8Filename);
        res.setHeader('Content-Disposition', `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encoded}`);
      } catch (e) {
        console.warn('Failed to set RFC5987 Content-Disposition, falling back to ASCII-only:', e && e.message);
        try { res.setHeader('Content-Disposition', `attachment; filename="${asciiFilename}"`); } catch (e2) {}
      }

      try { res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate'); } catch (e) {}
    }

    const bin = config.ytdlpPath || 'yt-dlp';
    const args = ['-f', String(formatId), '-o', '-', '--no-playlist', '--no-warnings', '--no-call-home', '--no-check-certificate', url];
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });

    child.on('error', (err) => {
      console.error('yt-dlp spawn error', err);
      try {
        if (!res.headersSent) {
          const body = { error: 'yt-dlp spawn error', details: err.message || String(err) };
          if (process.env.NODE_ENV !== 'production') body.stderr = (err.stderr || '');
          return res.status(500).json(body);
        } else { res.end(); }
      } catch (e) {}
    });

    const guard = withTimeout(child, config.processTimeout || 120000, () => { try { child.kill('SIGKILL'); } catch(e){} });

    child.stderr.on('data', (chunk) => {
      if (opts.onProgress) opts.onProgress(chunk.toString());
      if (process.env.NODE_ENV !== 'production') {
        console.debug('[yt-dlp stderr]', chunk.toString().slice(0, 1000));
      }
    });

    child.stdout.on('error', (err) => {
      console.error('stdout error', err);
      try { res.end(); } catch (e) {}
    });

    child.on('close', (code) => {
      guard.clear && guard.clear();
      if (!res.writableEnded) try { res.end(); } catch (e) {}
    });

    if (opts.req) opts.req.on('close', () => { try { child.kill('SIGKILL'); } catch (e) {} });

    child.stdout.pipe(res);

    return child;
  }
};