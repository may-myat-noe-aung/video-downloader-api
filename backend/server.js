// backend/server.js
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const { spawnSync } = require('child_process');

const { findDownloader, loaders } = require('./downloaders');
const config = require('./config');

const app = express();

// --- Optional startup check for yt-dlp availability (helpful in dev) ---
try {
  const bin = config.ytdlpPath || 'yt-dlp';
  const check = spawnSync(bin, ['--version'], { stdio: 'ignore' });
  if (check.error || check.status !== 0) {
    console.warn(`Warning: yt-dlp not found or failed to run at "${bin}". Streaming endpoints will fail until yt-dlp is installed. Install it or set YTDLP_PATH in .env`);
  } else {
    console.log(`yt-dlp found at "${bin}".`);
  }
} catch (e) {
  console.warn('yt-dlp check failed:', e && e.message ? e.message : e);
}

// Security headers (Helmet)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
    }
  }
}));

// CORS setup: permissive in development, strict in production
const isDev = (process.env.NODE_ENV || 'development') !== 'production';
if (isDev) {
  app.use(cors());          // reflect request Origin to Access-Control-Allow-Origin
  app.options('*', cors()); // preflight for all routes
  console.log('CORS: permissive mode (development)');
} else {
  const corsOptions = {
    origin: function (origin, callback) {
      // allow non-browser requests (no Origin header): curl, Postman
      if (!origin) return callback(null, true);

      const allowed = (config.allowedOrigins || []).map(s => s.trim()).filter(Boolean);
      if (allowed.includes(origin)) return callback(null, true);

      // fallback allow common localhost variants if needed
      try {
        const u = new URL(origin);
        const host = u.hostname;
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
          return callback(null, true);
        }
      } catch (e) {
        // ignore parse errors and reject
      }

      console.warn('CORS blocked origin:', origin);
      return callback(new Error('Not allowed by CORS'));
    },
    optionsSuccessStatus: 200
  };

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  console.log('CORS: strict mode (production)');
}

// Logging
app.use(morgan('combined'));

// Body parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiter for API endpoints
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30
});
app.use('/api/', limiter);

// Healthcheck
app.get('/health', (req, res) => res.json({ ok: true }));

// GET /api/info?url=...&platform=...
// app.get('/api/info', async (req, res) => {
//   const url = req.query.url;
//   const platform = req.query.platform;
//   if (!url) return res.status(400).json({ error: 'url required' });

//   const downloader = findDownloader({ platform, url });
//   if (!downloader) return res.status(400).json({ error: 'unsupported platform' });

//   try {
//     const info = await downloader.getInfo(url);
//     return res.json({ platform: downloader.name, info });
//   } catch (err) {
//     console.error('getInfo error', err);
//     return res.status(500).json({ error: 'failed to get info', details: err && err.message ? err.message : String(err) });
//   }
// });
app.get('/api/info', async (req, res) => {
  const url = req.query.url;
  const platform = req.query.platform;

  if (!url) {
    return res.status(400).json({ error: 'url required' });
  }

  const downloader = findDownloader({ platform, url });

  console.log('Selected Downloader:', downloader?.name);
  console.log('URL:', url);

  if (!downloader) {
    return res.status(400).json({ error: 'unsupported platform' });
  }

  try {
    const info = await downloader.getInfo(url);
    return res.json({ platform: downloader.name, info });
  } catch (err) {
    console.error('getInfo error', err);
    return res.status(500).json({
      error: 'failed to get info',
      details: err.message
    });
  }
});

// POST /api/download
// body: { url, platform, format, mode } mode = 'stream' | 'url'
app.post('/api/download', async (req, res) => {
  const { url, platform, format, mode } = req.body || {};
  if (!url) {
    return res.status(400).json({ error: 'url required' });
  }

  const downloader = findDownloader({ platform, url });
    console.log('Selected Downloader:', downloader?.name);
  console.log('URL:', url);
  if (!downloader) {
    return res.status(400).json({ error: 'unsupported platform' });
  }

  try {
    if (mode === 'url') {
      // Return direct ephemeral URL (simpler path)
      try {
        const direct = await downloader.getDirectUrl(url, format);
        return res.json({ url: direct, platform: downloader.name });
      } catch (err) {
        console.error('[/api/download] getDirectUrl error:', err);
        return res.status(500).json({ error: 'failed to get direct url', details: err && err.message ? err.message : String(err) });
      }
    }

    // STREAM MODE
    // 1) Fetch metadata
    let info;
    try {
      info = await downloader.getInfo(url);
    } catch (err) {
      console.error('[/api/download] getInfo error:', err);
      return res.status(500).json({ error: 'failed to fetch metadata', details: err && err.message ? err.message : String(err) });
    }

    // 2) Prepare filename + content-type guess
    const rawTitle = (info && (info.title || info.fulltitle)) || 'download';
    const safeTitle = String(rawTitle).replace(/[\/\\?%*:|"<>]/g, '_').trim() || 'download';

    // try to infer ext from formats metadata if present
    let ext = 'mp4';
    if (info && Array.isArray(info.formats) && info.formats.length) {
      const f = info.formats.find(ff => ff.ext) || info.formats[0];
      if (f && f.ext) ext = f.ext;
    }
    const filename = `${safeTitle}.${ext}`;

    // set headers BEFORE spawning
    if (!res.headersSent) {
      let contentType = 'application/octet-stream';
      const low = (ext || '').toLowerCase();
      if (low === 'mp4' || low === 'm4v') contentType = 'video/mp4';
      else if (low === 'webm') contentType = 'video/webm';
      else if (low === 'mp3') contentType = 'audio/mpeg';
      else if (low === 'm4a') contentType = 'audio/mp4';

      try { res.setHeader('Content-Type', contentType); } catch (e) {}
      try { res.setHeader('Content-Disposition', `attachment; filename="${filename}"`); } catch (e) {}
      try { res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate'); } catch (e) {}
    }

    // 3) Spawn/stream via downloader.stream
    try {
     const childOrPromise = downloader.stream(
  url,
  format,
  res,
  {
    req,
    info,
    onProgress: (msg) => {}
  }
);

      // If the downloader returns a Promise, await it (some implementations might)
      if (childOrPromise && typeof childOrPromise.then === 'function') {
        await childOrPromise;
      }

      // The stream pipes to res and will close when done.
      return;
    } catch (err) {
      console.error('[/api/download] stream() synchronous error:', err);
      if (!res.headersSent) {
        return res.status(500).json({ error: 'stream failed', details: err && err.message ? err.message : String(err) });
      } else {
        try { res.end(); } catch (e) {}
        return;
      }
    }

  } catch (err) {
    console.error('Unexpected /api/download error:', err);
    if (!res.headersSent) return res.status(500).json({ error: 'unexpected server error', details: err && err.message ? err.message : String(err) });
    try { res.end(); } catch (e) {}
  }
});

// GET supported platforms
app.get('/api/platforms', (req, res) => {
  return res.json({ platforms: Object.keys(loaders) });
});

// Generic 404 handler
app.use((req, res) => res.status(404).json({ error: 'not found' }));

// Development helpers: log uncaught exceptions/rejections (do not rely on this for production)
process.on('uncaughtException', (err) => {
  console.error('uncaughtException', err);
});
process.on('unhandledRejection', (reason, p) => {
  console.error('unhandledRejection', reason);
});

const port = config.port || 4000;
app.listen(port, () => {
  console.log(`Backend listening on ${port}`);
});