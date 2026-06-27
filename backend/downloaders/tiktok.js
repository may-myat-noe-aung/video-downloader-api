// // backend/downloaders/tiktok.js
// const { spawn } = require('child_process');
// const youtubedl = require('youtube-dl-exec');
// const { withTimeout } = require('../utils/processTimeout');
// const config = require('../config');

// module.exports = {
//   name: 'tiktok',

//   validate: (url) => {
//     const re = /(?:tiktok\.com\/@[^\/\s]+\/video\/\d+)|(?:vm\.tiktok\.com\/\w+)|(?:vt\.tiktok\.com\/\w+)|(?:tiktok\.com\/v\/\d+)/i;
//     return re.test(url);
//   },

//   getInfo: async (url) => {
//     const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
//     const info = await youtubedl(url, {
//       dumpSingleJson: true,
//       noWarnings: true,
//       noCallHome: true,
//       preferFreeFormats: true,
//       noCheckCertificate: true,
//       userAgent: ua
//     });
//     return info;
//   },

//   getDirectUrl: async (url, format) => {
//     const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
//     const opts = {
//       getUrl: true,
//       noWarnings: true,
//       noCallHome: true,
//       noCheckCertificate: true,
//       preferFreeFormats: true,
//       userAgent: ua
//     };
//     if (format) opts.format = format;
//     const result = await youtubedl(url, opts);
//     return (result || '').toString().trim();
//   },

//   stream: async (url, format, res, opts = {}) => {
//     const ytdlp = config.ytdlpPath || 'yt-dlp';
//     const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
//     const args = [
//       '-f', format || 'best',
//       '-o', '-',
//       '--no-warnings',
//       '--no-call-home',
//       '--no-check-certificate',
//       '--user-agent', ua,
//       url
//     ];

//     const child = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });

//     child.on('error', (err) => {
//       console.error('tiktok yt-dlp spawn error', err);
//       try {
//         if (!res.headersSent) {
//           res.status(500).json({ error: 'yt-dlp binary not found or failed to start', details: err.message });
//         } else {
//           res.end();
//         }
//       } catch (e) {}
//     });

//     const guard = withTimeout(child, config.processTimeout, () => {
//       console.warn('tiktok yt-dlp process timed out and was killed.');
//     });

//     if (!res.headersSent) {
//       res.setHeader('Content-Type', 'application/octet-stream');
//       res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
//     }

//     child.stderr.on('data', (chunk) => {
//       const txt = chunk.toString();
//       if (opts.onProgress) opts.onProgress(txt);
//     });

//     child.stdout.on('error', (err) => {
//       console.error('tiktok child stdout error', err);
//       try { res.end(); } catch (e) {}
//     });

//     child.on('close', () => guard.clear && guard.clear());

//     if (opts.req) {
//       opts.req.on('close', () => {
//         try { child.kill('SIGKILL'); } catch (e) {}
//       });
//     }

//     child.stdout.pipe(res);
//     return child;
//   }
// };
const { spawn } = require('child_process');
const youtubedl = require('youtube-dl-exec');
const { withTimeout } = require('../utils/processTimeout');
const config = require('../config');

module.exports = {
  name: 'tiktok',

  validate: (url) => {
    const re = /(?:tiktok\.com\/@[^\/\s]+\/video\/\d+)|(?:vm\.tiktok\.com\/\w+)|(?:vt\.tiktok\.com\/\w+)|(?:tiktok\.com\/v\/\d+)/i;
    return re.test(url);
  },

  getInfo: async (url) => {
    // config.YTDLP_PATH ကို သုံးပြီး လှမ်းခေါ်ရန် ပုံစံပြောင်းလဲထားသည်
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
    const info = await youtubedl(url, {
      dumpSingleJson: true,
      noWarnings: true,
      noCallHome: true,
      preferFreeFormats: true,
      noCheckCertificate: true,
      userAgent: ua
    }, {
      path: config.YTDLP_PATH // <--- စက်ထဲက လမ်းကြောင်းအမှန်အတိုင်း ရှာခိုင်းခြင်း
    });
    return info;
  },

  getDirectUrl: async (url, format) => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
    const opts = {
      getUrl: true,
      noWarnings: true,
      noCallHome: true,
      noCheckCertificate: true,
      preferFreeFormats: true,
      userAgent: ua
    };
    if (format) opts.format = format;
    
    const result = await youtubedl(url, opts, { path: config.YTDLP_PATH });
    return (result || '').toString().trim();
  },

  stream: async (url, format, res, opts = {}) => {
    // ⚠️ FIX: config.ytdlpPath ကို စာလုံးအကြီး YTDLP_PATH သို့ ပြောင်းလဲပြင်ဆင်ထားသည်
    const ytdlp = config.YTDLP_PATH || 'yt-dlp';
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36';
    
    // TikTok အတွက် အဆင်ပြေဆုံး Format ကို ရွေးချယ်ခြင်း
    const chosenFormat = format || 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best';

    const args = [
      '-f', chosenFormat,
      '-o', '-', // stdout ထဲ တိုက်ရိုက် stream စီးဆင်းစေရန်
      '--no-warnings',
      '--no-call-home',
      '--no-check-certificate',
      '--user-agent', ua,
      url
    ];

    const child = spawn(ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });

    child.on('error', (err) => {
      console.error('tiktok yt-dlp spawn error:', err);
      try {
        if (!res.headersSent) {
          res.status(500).json({ error: 'yt-dlp binary not found or failed to start', details: err.message });
        } else {
          res.end();
        }
      } catch (e) {}
    });

    const guard = withTimeout(child, config.processTimeout || 60000, () => {
      console.warn('tiktok yt-dlp process timed out and was killed.');
    });

    // Header များကို server.js က ကြိုတင်သတ်မှတ်ပြီးပါက ထပ်မသတ်မှတ်ရန် စစ်ဆေးခြင်း
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }

    child.stderr.on('data', (chunk) => {
      const txt = chunk.toString();
      if (opts.onProgress) opts.onProgress(txt);
    });

    child.stdout.on('error', (err) => {
      console.error('tiktok child stdout error', err);
      try { res.end(); } catch (e) {}
    });

    child.on('close', () => {
      if (guard && guard.clear) guard.clear();
      if (!res.writableEnded) {
        try { res.end(); } catch (e) {}
      }
    });

    if (opts.req) {
      opts.req.on('close', () => {
        try { child.kill('SIGKILL'); } catch (e) {}
      });
    }

    child.stdout.pipe(res);
    return child;
  }
};