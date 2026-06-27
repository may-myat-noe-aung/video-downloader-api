const { spawn } = require('child_process');
const config = require('../config');
const { withTimeout } = require('../utils/processTimeout');

module.exports = {
  name: 'generic',

  validate: (url) => {
    return /https?:\/\/(www\.)?[^\s]+/.test(url);
  },

  getInfo: async (url) => {
    return new Promise((resolve, reject) => {
      const child = spawn(config.ytdlpPath || 'yt-dlp', [
        '--dump-single-json',
        '--no-warnings',
        '--no-call-home',
        '--no-check-certificate',
        url
      ]);

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', d => stdout += d.toString());
      child.stderr.on('data', d => stderr += d.toString());

      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(stderr));
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(e);
        }
      });
    });
  },

  getDirectUrl: async (url, format) => {
    return new Promise((resolve, reject) => {
      const args = [
        '--get-url',
        '--no-warnings',
        '--no-call-home',
        '--no-check-certificate'
      ];

      if (format) args.push('-f', format);
      args.push(url);

      const child = spawn(config.ytdlpPath || 'yt-dlp', args);

      let out = '';
      let err = '';

      child.stdout.on('data', d => out += d.toString());
      child.stderr.on('data', d => err += d.toString());

      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(err));
        resolve(out.trim());
      });
    });
  },

  stream: async (url, format, res, opts = {}) => {
    const args = [
      '-f',
      format || 'best',
      '-o',
      '-',
      '--no-warnings',
      '--no-call-home',
      '--no-check-certificate',
      '--no-playlist',
      url
    ];

    const child = spawn(config.ytdlpPath || 'yt-dlp', args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const guard = withTimeout(child, config.processTimeout || 120000, () => {
      try {
        child.kill('SIGKILL');
      } catch (e) {}
    });

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    child.stdout.pipe(res);

    child.stderr.on('data', (chunk) => {
      if (opts.onProgress) {
        opts.onProgress(chunk.toString());
      }
    });

    child.on('close', () => {
      guard.clear();
      if (!res.writableEnded) res.end();
    });

    if (opts.req) {
      opts.req.on('close', () => {
        try {
          child.kill('SIGKILL');
        } catch (e) {}
      });
    }

    return child;
  }
};