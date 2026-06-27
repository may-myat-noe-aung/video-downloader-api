const fs = require('fs');
const path = require('path');

const loaders = {};
const downloadersDir = __dirname;

fs.readdirSync(downloadersDir).forEach(file => {
  if (file === 'index.js') return;
  const full = path.join(downloadersDir, file);
  if (fs.statSync(full).isFile() && full.endsWith('.js')) {
    const module = require(full);
    if (module && module.name) {
      loaders[module.name] = module;
    }
  }
});

/**
 * findDownloader(platformOrUrl)
 * - If platformArg provided and matches loader name, return that module.
 * - Else try to auto-detect by running validate(url) on all modules.
 */
function findDownloader({ platform, url }) {
  if (platform && loaders[platform]) return loaders[platform];

  if (!url) return null;
  for (const name of Object.keys(loaders)) {
    try {
      if (loaders[name].validate && loaders[name].validate(url)) {
        return loaders[name];
      }
    } catch (e) {
      // continue
    }
  }
  // fallback to generic downloader if present
  if (loaders['generic']) return loaders['generic'];
  return null;
}

module.exports = { loaders, findDownloader };