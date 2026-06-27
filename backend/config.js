require('dotenv').config();

module.exports = {
  port: process.env.PORT || 4000,
  ytdlpPath: process.env.YTDLP_PATH || 'yt-dlp', // fallback to PATH
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(','),
  processTimeout: parseInt(process.env.PROCESS_TIMEOUT || '120000', 10)
};