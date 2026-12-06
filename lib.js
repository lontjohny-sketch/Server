'use strict';

// Pure helpers. No Discord or network code in here so it can be tested alone.

const OPT_TYPES = new Set([3, 4, 5, 6, 7, 8, 10]);
const ERLC_ACTS = ['status', 'players', 'staff', 'kick', 'ban', 'announce', 'custom'];
const ERLC_DANGEROUS = new Set(['kick', 'ban', 'announce', 'custom']);
const STATUSES = new Set(['online', 'idle', 'dnd', 'invisible']);
const ACTIVITY_TYPES = new Set(['Playing', 'Watching', 'Listening to', 'Competing in']);

const str = (v, n) => String(v == null ? '' : v).slice(0, n);

function slug(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
}

function hexToInt(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  return m ? parseInt(m[1], 16) : 0x1f4fff;
}

function isHttpUrl(u) {
  return /^https?:\/\/[^\s]+$/i.test(u || '');
}

// Turn whatever the dashboard sent into a safe, known shape.
function cleanConfig(raw) {
  raw = raw || {};
  const commands = [];
  const seen = new Set();

  (Array.isArray(raw.commands) ? raw.commands : []).slice(0, 100).forEach((c) => {
    const name = slug(c && c.name);
    if (!name || seen.has(name)) return;
    seen.add(name);
    const emb = (c && c.emb) || {};
    const opts = [];
    const optSeen = new Set();
    (Array.isArray(c.opts) ? c.opts : []).slice(0, 10).forEach((o) => {
      const n = slug(o && o.n);
      const t = parseInt(o && o.t, 10);
      if (!n || optSeen.has(n) || !OPT_TYPES.has(t)) return;
      optSeen.add(n);
      opts.push({ n, t, r: !!o.r });
    });
    commands.push({
      name,
      desc: str(c.desc || c.reply || name, 100) || name,
      kind: c.kind === 'embed' ? 'embed' : 'text',
      text: str(c.text != null ? c.text : c.reply, 2000),
      emb: {
        title: str(emb.title, 256),
        desc: str(emb.desc, 2000),
        color: str(emb.color, 7),
        footer: str(emb.footer, 200),
        thumb: isHttpUrl(emb.thumb) ? str(emb.thumb, 500) : '',
      },
      hidden: !!c.hidden,
      opts,
    });
  });

  const erlc = [];
  (Array.isArray(raw.erlc) ? raw.erlc : []).slice(0, 50).forEach((c) => {
    const name = slug(c && c.name);
    if (!name || seen.has(name) || ERLC_ACTS.indexOf(c.act) === -1) return;
    seen.add(name);
    erlc.push({
      name,
      act: c.act,
      reply: str(c.reply, 200),
      role: str(c.role, 40),
    });
  });

  const look = raw.look || {};
  return {
    commands,
    erlc,
    look: {
      status: STATUSES.has(look.status) ? look.status : 'online',
      type: ACTIVITY_TYPES.has(look.type) ? look.type : 'Playing',
      text: str(look.text, 60),
    },
  };
}

// Options an ER:LC command needs, based on what it does.
function erlcOptions(act) {
  if (act === 'kick' || act === 'ban') {
    return [{ name: 'player', description: 'Roblox username', type: 3, required: true }];
  }
  if (act === 'announce') {
    return [{ name: 'message', description: 'Message to show in the server', type: 3, required: true }];
  }
  if (act === 'custom') {
    return [{ name: 'command', description: 'The in-game command to run', type: 3, required: true }];
  }
  return [];
}

// What we register with Discord.
function buildCommands(cfg) {
  const out = [];
  cfg.commands.forEach((c) => {
    const options = c.opts
      .slice()
      .sort((a, b) => (b.r ? 1 : 0) - (a.r ? 1 : 0))
      .map((o) => ({
        name: o.n,
        description: ('Option: ' + o.n).slice(0, 100),
        type: o.t,
        required: !!o.r,
      }));
    out.push({ name: c.name, description: c.desc, options, dmPermission: false });
  });
  cfg.erlc.forEach((c) => {
    out.push({
      name: c.name,
      description: ('ER:LC - ' + c.act).slice(0, 100),
      options: erlcOptions(c.act),
      dmPermission: false,
    });
  });
  return out;
}

// Replace {user}, {server}, {option_name} in a reply.
function render(text, vars) {
  return String(text).replace(/\{([a-z0-9_-]+)\}/gi, (m, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m
  );
}

// Build the message payload for a normal custom command.
function buildReply(cmd, vars) {
  const payload = { allowedMentions: { parse: [] } };
  if (cmd.hidden) payload.flags = 64;
  const text = render(cmd.text || '', vars).trim();
  if (cmd.kind === 'embed') {
    const e = {};
    const title = render(cmd.emb.title || '', vars).trim();
    const desc = render(cmd.emb.desc || '', vars).trim();
    if (title) e.title = title.slice(0, 256);
    if (desc) e.description = desc.slice(0, 4000);
    e.color = hexToInt(cmd.emb.color);
    if (cmd.emb.footer) e.footer = { text: render(cmd.emb.footer, vars).slice(0, 200) };
    if (cmd.emb.thumb) e.thumbnail = { url: cmd.emb.thumb };
    if (title || desc) payload.embeds = [e];
    if (text) payload.content = text.slice(0, 2000);
    if (!payload.embeds && !payload.content) payload.content = '(empty reply)';
  } else {
    payload.content = (text || '(empty reply)').slice(0, 2000);
  }
  return payload;
}

// Only simple Roblox style names go to the game.
function safePlayer(v) {
  return /^[A-Za-z0-9_]{3,20}$/.test(v || '') ? v : null;
}

function safeLine(v, max) {
  return String(v || '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

module.exports = {
  slug, hexToInt, cleanConfig, buildCommands, render, buildReply,
  safePlayer, safeLine, erlcOptions, ERLC_DANGEROUS, ERLC_ACTS,
};
