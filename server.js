'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client, GatewayIntentBits, ActivityType } = require('discord.js');
const lib = require('./lib');

const TOKEN = process.env.DISCORD_TOKEN;
const ADMIN_KEY = process.env.ADMIN_KEY;
const ERLC_KEY = process.env.ERLC_SERVER_KEY || '';
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(process.env.DATA_DIR || __dirname, 'config.json');

if (!TOKEN || !ADMIN_KEY) {
  console.error('Missing DISCORD_TOKEN or ADMIN_KEY environment variable.');
  process.exit(1);
}
if (ADMIN_KEY.length < 16) {
  console.error('ADMIN_KEY is too short. Use at least 16 random characters.');
  process.exit(1);
}

// ---------- saved config ----------
let cfg = lib.cleanConfig({});
try {
  cfg = lib.cleanConfig(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
  console.log('Loaded', cfg.commands.length, 'commands and', cfg.erlc.length, 'ER:LC commands.');
} catch (e) {
  console.log('No saved config yet. Hit Sync in the dashboard.');
}
function saveConfig() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(cfg)); } catch (e) { console.error('Could not save config:', e.message); }
}

// ---------- discord bot ----------
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const ACTIVITY = {
  'Playing': ActivityType.Playing,
  'Watching': ActivityType.Watching,
  'Listening to': ActivityType.Listening,
  'Competing in': ActivityType.Competing,
};

function applyPresence() {
  if (!client.user) return;
  const l = cfg.look;
  client.user.setPresence({
    status: l.status,
    activities: l.text ? [{ name: l.text, type: ACTIVITY[l.type] != null ? ACTIVITY[l.type] : ActivityType.Playing }] : [],
  });
}

client.once('ready', () => {
  console.log('Bot online as', client.user.tag);
  applyPresence();
});

// ---------- ER:LC ----------
async function erlcApi(route, method, body) {
  if (!ERLC_KEY) throw new Error('The ER:LC server key is not set on the host.');
  const r = await fetch('https://api.policeroleplay.community/v1' + route, {
    method: method || 'GET',
    headers: { 'server-key': ERLC_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await r.json(); } catch (e) { /* empty body */ }
  if (!r.ok) throw new Error((data && data.message) || ('ER:LC API error ' + r.status));
  return data;
}

function playerName(p) {
  return String((p && p.Player) || '').split(':')[0];
}

async function runErlc(cmd, i) {
  const vars = { user: '<@' + i.user.id + '>', username: i.user.username };
  switch (cmd.act) {
    case 'status': {
      const s = await erlcApi('/server');
      vars.name = s.Name; vars.players = s.CurrentPlayers; vars.max = s.MaxPlayers; vars.joinkey = s.JoinKey;
      return lib.render(cmd.reply || '**{name}**: {players}/{max} players. Join code: {joinkey}', vars);
    }
    case 'players': {
      const list = await erlcApi('/server/players');
      const names = (Array.isArray(list) ? list : []).map(playerName).filter(Boolean);
      vars.players = names.length; vars.list = names.join(', ') || 'nobody';
      return lib.render(cmd.reply || '**{players}** players: {list}', vars).slice(0, 1900);
    }
    case 'staff': {
      const list = await erlcApi('/server/players');
      const staff = (Array.isArray(list) ? list : []).filter((p) => p.Permission && p.Permission !== 'Normal');
      vars.count = staff.length; vars.list = staff.map((p) => playerName(p) + ' (' + p.Permission + ')').join(', ') || 'none';
      return lib.render(cmd.reply || '**{count}** staff in game: {list}', vars).slice(0, 1900);
    }
    case 'kick':
    case 'ban': {
      const who = lib.safePlayer(i.options.getString('player'));
      if (!who) return 'That does not look like a valid Roblox username.';
      await erlcApi('/server/command', 'POST', { command: ':' + cmd.act + ' ' + who });
      vars.player = who;
      return lib.render(cmd.reply || 'Done: ' + cmd.act + ' ' + who, vars);
    }
    case 'announce': {
      const msg = lib.safeLine(i.options.getString('message'), 200);
      if (!msg) return 'Type a message to send.';
      await erlcApi('/server/command', 'POST', { command: ':m ' + msg });
      return lib.render(cmd.reply || 'Message sent to the server.', vars);
    }
    case 'custom': {
      let line = lib.safeLine(i.options.getString('command'), 200);
      if (!line) return 'Type a command to run.';
      if (line[0] !== ':') line = ':' + line;
      await erlcApi('/server/command', 'POST', { command: line });
      return lib.render(cmd.reply || 'Command sent: ' + line, vars);
    }
    default:
      return 'Unknown ER:LC action.';
  }
}

function canUseErlc(cmd, i) {
  const m = i.member;
  if (!m || !m.permissions) return false;
  if (m.permissions.has('Administrator')) return true;
  if (cmd.role) {
    const want = cmd.role.toLowerCase();
    return m.roles.cache.some((r) => r.name.toLowerCase() === want);
  }
  // No role set: harmless actions are open, risky ones need Manage Server.
  return lib.ERLC_DANGEROUS.has(cmd.act) ? m.permissions.has('ManageGuild') : true;
}

// ---------- slash commands ----------
client.on('interactionCreate', async (i) => {
  if (!i.isChatInputCommand()) return;
  try {
    const erlcCmd = cfg.erlc.find((c) => c.name === i.commandName);
    if (erlcCmd) {
      if (!i.guild) return void (await i.reply({ content: 'Use this in a server.', flags: 64 }));
      if (!canUseErlc(erlcCmd, i)) {
        return void (await i.reply({ content: 'You are not allowed to use this command.', flags: 64 }));
      }
      await i.deferReply();
      let text;
      try { text = await runErlc(erlcCmd, i); } catch (e) { text = 'ER:LC error: ' + e.message; }
      return void (await i.editReply({ content: String(text).slice(0, 2000), allowedMentions: { parse: [] } }));
    }

    const cmd = cfg.commands.find((c) => c.name === i.commandName);
    if (!cmd) return void (await i.reply({ content: 'That command was removed. Ask staff to sync again.', flags: 64 }));

    const vars = {
      user: '<@' + i.user.id + '>',
      username: i.user.username,
      server: i.guild ? i.guild.name : 'this server',
    };
    cmd.opts.forEach((o) => {
      const opt = i.options.get(o.n);
      if (!opt || opt.value == null) return;
      let v = opt.value;
      if (o.t === 6) v = '<@' + v + '>';
      else if (o.t === 8) v = '<@&' + v + '>';
      else if (o.t === 7) v = '<#' + v + '>';
      vars[o.n] = v;
    });
    await i.reply(lib.buildReply(cmd, vars));
  } catch (e) {
    console.error('Interaction error:', e.message);
    try {
      if (i.deferred || i.replied) await i.editReply({ content: 'Something went wrong.' });
      else await i.reply({ content: 'Something went wrong.', flags: 64 });
    } catch (x) { /* nothing more we can do */ }
  }
});

// ---------- dashboard api ----------
const fails = new Map();
function tooManyFails(ip) {
  const now = Date.now();
  const list = (fails.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  fails.set(ip, list);
  return list.length >= 20;
}

function authed(req) {
  const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const real = Buffer.from(ADMIN_KEY);
  return given.length === real.length && crypto.timingSafeEqual(given, real);
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Request too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('Bad JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, 'http://host');

  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
    return send(res, 200, { ok: true, bot: client.user ? client.user.tag : 'starting' });
  }

  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'x';
  if (tooManyFails(ip)) return send(res, 429, { message: 'Too many wrong keys. Wait 10 minutes.' });
  if (!authed(req)) {
    fails.get(ip).push(Date.now());
    return send(res, 401, { message: 'Wrong admin key' });
  }

  try {
    if (req.method === 'GET' && url.pathname === '/api/me') {
      if (!client.user) return send(res, 503, { message: 'Bot is still starting, try again in a few seconds.' });
      return send(res, 200, {
        id: client.user.id, username: client.user.username, avatar: client.user.avatar,
        guilds: client.guilds.cache.size, erlc: !!ERLC_KEY,
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/sync') {
      if (!client.user) return send(res, 503, { message: 'Bot is still starting, try again in a few seconds.' });
      const body = await readBody(req, 1024 * 1024);
      cfg = lib.cleanConfig(body);
      saveConfig();
      const list = lib.buildCommands(cfg);
      await client.application.commands.set(list);
      applyPresence();
      return send(res, 200, { count: list.length });
    }

    if (req.method === 'POST' && url.pathname === '/api/appearance') {
      if (!client.user) return send(res, 503, { message: 'Bot is still starting, try again in a few seconds.' });
      const b = await readBody(req, 12 * 1024 * 1024);
      const name = String(b.username || '').trim().slice(0, 32);
      if (name.length >= 2 && name !== client.user.username) await client.user.setUsername(name);
      if (typeof b.avatar === 'string' && /^data:image\/(png|jpeg|gif);base64,/.test(b.avatar)) {
        await client.user.setAvatar(b.avatar);
      }
      const clean = lib.cleanConfig({ look: { status: b.status || cfg.look.status, type: b.type || cfg.look.type, text: b.text != null ? b.text : cfg.look.text } });
      cfg.look = clean.look;
      saveConfig();
      applyPresence();
      return send(res, 200, { username: client.user.username, avatar: client.user.avatar, status: cfg.look.status });
    }

    return send(res, 404, { message: 'Not found' });
  } catch (e) {
    console.error('API error:', e.message);
    return send(res, 400, { message: e.message || 'error' });
  }
});

process.on('unhandledRejection', (e) => console.error('Unhandled:', e && e.message));

server.listen(PORT, () => console.log('TravBot host listening on port', PORT));
client.login(TOKEN).catch((e) => { console.error('Discord login failed:', e.message); process.exit(1); });
