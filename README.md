# TravBot host

This keeps your bot online, answers your commands, and applies the status
and activity you set in the dashboard.

## What you need

- Your bot token (Discord Developer Portal > your app > Bot > Reset Token)
- A free GitHub account
- A free Render account (render.com)

You do not need any privileged intents for this to work.

## Setup (about 10 minutes)

1. **Put these files on GitHub.** Make a new repository, click
   "uploading an existing file", and drag in `server.js`, `lib.js` and
   `package.json`. Commit.

2. **Make a Render web service.** On render.com choose New > Web Service,
   connect your repository, then set:
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free

3. **Add environment variables** (Environment tab):

   | Name | Value |
   |------|-------|
   | `DISCORD_TOKEN` | your bot token |
   | `ADMIN_KEY` | a long random password, 16+ characters. You pick it. |
   | `ALLOWED_ORIGIN` | your site, like `https://monumental-gumdrop-fd1d18.netlify.app` (optional but better) |
   | `ERLC_SERVER_KEY` | your ER:LC server key (only if you use ER:LC commands) |

   Never put your token in the dashboard, in GitHub files, or send it to
   anyone.

4. **Deploy.** When the log says `Bot online as ...`, copy your Render URL.
   It looks like `https://something.onrender.com`.

5. **Connect the dashboard.** Open your dashboard > Settings > TravBot host.
   Paste the URL and your `ADMIN_KEY`, then press Save and test.

6. **Hit Sync** on the Commands tab. Your commands now reply in Discord.

## Keeping it awake

Free Render web services go to sleep after a while with no visits, and a
sleeping service means your bot goes offline. Make a free account at
uptimerobot.com and add a monitor that pings
`https://your-url.onrender.com/health` every 5 minutes. Check Render's
current free plan terms, they can change.

## Good to know

- Saved commands live in `config.json` on the host. Free hosts can wipe that
  file when they restart. If your commands stop replying after a restart,
  open the dashboard and hit Sync again.
- The ER:LC part calls the PRC API and has not been tested against a live
  server yet. Kick, ban, message and custom commands need the Manage Server
  permission unless you set a role on the command.
- Templates in the Market are placeholder commands for now. Their full
  behavior (tickets, anti-raid and so on) is not built yet.
- Bot name changes are limited by Discord to about 2 per hour.
