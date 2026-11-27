const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { handleStudio } = require('./studio-server');

const root = __dirname;
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const DAILY_GUEST_LIMIT = 5000;
const RESERVATION_MS = 2 * 60 * 1000;
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mp4': 'video/mp4' };
const websiteFiles = new Set(['/index.html','/styles.css','/app.js','/login.html','/login.css','/login.js','/firebase-config.js','/apple.png','/email.png','/facebook.png','/github.png','/google.png','/guest.png','/loginbg.png','/worldforge-city.mp4']);
let guestDay = new Date().toISOString().slice(0, 10);
let guestsIssued = 0;
const guestUsernames = new Set();
const guestReservations = new Map();

function refreshGuestDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== guestDay) {
    guestDay = today;
    guestsIssued = 0;
    guestUsernames.clear();
    guestReservations.clear();
  }
  for (const [token, reservation] of guestReservations) {
    if (reservation.expiresAt <= Date.now()) {
      guestReservations.delete(token);
      guestUsernames.delete(reservation.username);
    }
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 2048) { reject(new Error('Request body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function handleGuestApi(req, res, pathname) {
  refreshGuestDay();
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: 'Use POST for this endpoint.' });
  if (pathname === '/api/guest/reserve') {
    if (guestsIssued + guestReservations.size >= DAILY_GUEST_LIMIT) {
      return sendJson(res, 429, { ok: false, code: 'guest-limit', message: 'Sorry, today’s guest spots are full. You can register an account to continue.' });
    }
    let username;
    do { username = String(crypto.randomInt(1000, 6001)); } while (guestUsernames.has(username));
    const token = crypto.randomUUID();
    guestUsernames.add(username);
    guestReservations.set(token, { username, expiresAt: Date.now() + RESERVATION_MS });
    return sendJson(res, 201, { ok: true, token, username });
  }
  readJson(req).then(({ token }) => {
    const reservation = guestReservations.get(token);
    if (!reservation) return sendJson(res, 410, { ok: false, code: 'reservation-expired', message: 'The guest spot expired. Please try again.' });
    if (pathname === '/api/guest/complete') {
      guestReservations.delete(token);
      guestsIssued += 1;
      return sendJson(res, 200, { ok: true, username: reservation.username, remaining: DAILY_GUEST_LIMIT - guestsIssued });
    }
    if (pathname === '/api/guest/release') {
      guestReservations.delete(token);
      guestUsernames.delete(reservation.username);
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { ok: false, message: 'Unknown guest endpoint.' });
  }).catch(error => sendJson(res, 400, { ok: false, message: error.message }));
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end('Bad request'); return; }
  if (pathname.split('/').some(segment => segment.startsWith('.'))) { res.writeHead(404).end('Not found'); return; }
  if (pathname.startsWith('/api/guest/')) return handleGuestApi(req, res, pathname);
  if (pathname === '/studio.html') { res.writeHead(302, { Location: '/studio/' }).end(); return; }
  if (pathname === '/studio') { res.writeHead(302, { Location: '/studio/' }).end(); return; }
  if (pathname === '/studio/' || pathname.startsWith('/studio/')) {
    const destination = pathname.slice('/studio'.length) || '/';
    req.url = new URL(req.url, 'http://localhost').search ? `${destination}${new URL(req.url, 'http://localhost').search}` : destination;
    return handleStudio(req, res);
  }
  if (['/studio.css', '/studio.js', '/studio-auth.js'].includes(pathname) || pathname.startsWith('/api/') || pathname.startsWith('/assets/') || pathname.startsWith('/data/assets/')) {
    return handleStudio(req, res);
  }
  if (pathname === '/') pathname = '/index.html';
  if (!websiteFiles.has(pathname)) { res.writeHead(404).end('Not found'); return; }
  const file = path.resolve(root, `.${pathname}`);
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403).end('Forbidden'); return; }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
    const headers = { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
      let start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
      let end = match[2] && match[1] ? Number(match[2]) : stat.size - 1;
      if (start >= stat.size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
      end = Math.min(end, stat.size - 1);
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});
server.listen(PORT, HOST, () => console.log(`Worldforge is running at http://localhost:${PORT}`));
