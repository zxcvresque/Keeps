<p align="center">
  <img src="docs/banner.png" alt="Keeps. Less lost. More found. A little order for your Telegram." width="100%">
</p>

<p align="center">
  <img alt="Runs locally" src="https://img.shields.io/badge/runs-locally-30d158?style=for-the-badge">
  <img alt="Lightweight: about 90 MB RAM" src="https://img.shields.io/badge/RAM-~90_MB-86e7b8?style=for-the-badge">
  <img alt="Telegram" src="https://img.shields.io/badge/Telegram-MTProto-26A5E4?style=for-the-badge&logo=telegram&logoColor=white">
  <img alt="Bun" src="https://img.shields.io/badge/Bun-runtime-f472b6?style=for-the-badge&logo=bun&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local-0F80CC?style=for-the-badge&logo=sqlite&logoColor=white">
  <img alt="MIT" src="https://img.shields.io/badge/license-MIT-ffd67e?style=for-the-badge">
</p>

<p align="center">
  <a href="https://zxcvresque.github.io/Keeps/"><b>Website</b></a> · <a href="https://zxcvresque.github.io/Keeps/#try"><b>Try it in your browser</b></a> · <a href="#-quick-start"><b>Quick start</b></a> · <a href="#-run-it-on-a-server-vps"><b>Run it on a server</b></a>
</p>

<p align="center">
  <code>#telegram</code> <code>#saved-messages</code> <code>#forum-topics</code> <code>#inbox-zero</code> <code>#local-first</code> <code>#keyboard-first</code>
</p>

**Keeps** sorts a big Telegram **Saved Messages** backlog into the topics of your own forum group. It's a calm, keyboard-first interface that runs on your device. Every move is copied, checked in its topic, and only then removed from Saved. Every step can be undone.

---

## ✨ Features

| | |
| --- | --- |
| 🗂️ **Sort into topics** | One key per decision: move, keep, skip or delete. Suggestions learn from where similar messages went. |
| ✅ **Verified moves** | Five checks on every copy before anything leaves Saved. Albums move as one unit. |
| ↩️ **Undo everything** | ⌘Z at any stage, even after the delete: the message is re-forwarded back into Saved. |
| 🧪 **Dry run by default** | Copies and verifies, never deletes, until you switch it off. |
| 🔎 **Search** | ⌘K for a quick jump; ⇧↩ opens a full visual search with kind and date/period filters, and "Try searching" words from your own saves. |
| ⚡ **Auto-sort rules** | When 5+ unsorted messages share a site, file-name pattern or source, Keeps offers a rule: sort them automatically, review them first under **Auto sort** in the sidebar, or delete them all. **Snooze all** hides suggestions until you click **Auto sort → Suggestions**. |
| 📈 **Progress** | Sorted today and this week, a 14-day chart, your pace and an estimated finish date, in the progress-bar popover. |
| 📌 **Bookmarks & notes** | Bookmarks get pinned in their topic. Notes are posted under the copy; a batch gets a "Note for: From \| Till" with links. |
| 🤖 **AI helpers** | Optional, any provider (Groq, Gemini, OpenAI…): topic suggestions learned from how you've sorted so far, and resource notes (title, description, 5 tags). Vision models read the pictures too. |
| 🖼️ **Real previews** | Photos, videos, link cards, images and videos sent as files, PDF/text previews on click. Big videos show 5 frames first, read without downloading the whole file (needs `ffmpeg`). |
| 🏷️ **Topic tools** | Create topics with Telegram's default icons and a pinned description; rename them, change their icon or remove them. |
| 🌗 **Light & dark** | An animated theme switch, glass topic folders, and Reduce motion in Settings. |
| 🔄 **Stays current** | New saves appear on their own (checked every minute and when you return to the window). |
| 💾 **Backups** | A daily copy of your decisions, topics and ledger (last 7 kept, never the Telegram session); "Back up now" in Settings. |
| 🪶 **Lightweight** | About 90 MB of RAM and near-zero CPU when idle. Your index and decisions take a few MB; the media preview cache is capped at 2 GB and can be cleared anytime. Fine on a 512 MB VPS. |
| 🐢 **Polite pacing** | One write about every 2 s, and `FLOOD_WAIT` is respected exactly. Indexing 5,000 messages takes about 51 requests. |

## 🚀 Quick start

> Needs [Bun](https://bun.sh) 1.1+, [Git](https://git-scm.com) and a Telegram account. Runs on macOS, Linux and Windows (natively, no WSL).
>
> No Bun yet? macOS / Linux: `curl -fsSL https://bun.sh/install | bash` · Windows (PowerShell): `powershell -c "irm bun.sh/install.ps1 | iex"`

```bash
git clone https://github.com/zxcvresque/Keeps.git && cd Keeps
```

```bash
bun install
```

```bash
bun start
```

Open **http://127.0.0.1:5317**. The first run walks you through it:

1. **API ID** and **API hash** from <https://my.telegram.org> → API development tools (create an app; any name, platform Web).
2. **Phone → code → 2FA password** (if you have one). You type them, and they go only to Telegram.
3. **Your group:** Keeps creates a forum group for you (name and photo are yours to pick), or uses one you already have.

**No config files to write.** Everything is set up in the browser, and later changed in **Settings → Configuration**. Keeps saves it for you in an owner-only `.env`. (Prefer files? `.env.example` lists every option.)

> Want it on a server, reachable from your phone? See [Run it on a server](#-run-it-on-a-server-vps).

### Try it without an account

Open the **[online demo](https://zxcvresque.github.io/Keeps/#try)**: the real interface in your browser, with made-up chats. Nothing to install, nothing sent anywhere.

Or locally, with a fake Telegram:

```bash
bun run demo
```

## 🛠️ Local setups

| Setup | Command | URL |
| --- | --- | --- |
| **Everyday use** (build + serve) | `bun start` | http://127.0.0.1:5317 |
| **Demo data** | `bun run demo` | http://127.0.0.1:5317 |
| **Develop** API | `bun run dev` | http://127.0.0.1:5317 |
| **Develop** UI with hot reload | `bun run dev:ui` (alongside `dev`) | http://localhost:5173 |
| **Other port** | `PORT=5318 bun start` | http://127.0.0.1:5318 |
| **Website + online demo** | `bun run site` → serve `dist-site/` | any static server |
| **Welcome screen** | `python3 landing/build.py` → open `landing/keeps.html` | file / any static server |

**Desktop shortcut:** on macOS, a `.command` file containing `cd /path/to/Keeps && bun start`; on Windows, a `Keeps.bat` file containing `cd /d C:\path\to\Keeps && bun start`. Double-click it to start Keeps, and the browser opens by itself.

## 🌐 Run it on a server (VPS)

One script sets up everything with Docker: the app, HTTPS, a login page, and the address. It works on any Linux VPS (Ubuntu, Debian, Fedora, Alpine…). Keeps itself runs in about 90 MB of RAM; 1 GB is recommended only for the one-time build (add swap on a 512 MB box). Plan for about 3.5 GB of disk: 1 GB for the Docker images, and up to 2 GB for the preview cache.

```bash
git clone https://github.com/zxcvresque/Keeps.git && cd Keeps && sudo ./deploy/install.sh
```

The script installs Docker if it's missing, then asks how you want to open Keeps, with step-by-step help for each answer:

| Option | You need | What happens |
| --- | --- | --- |
| **1 · DuckDNS** (no domain) | A free account at [duckdns.org](https://www.duckdns.org): a subdomain and its token | `yourname.duckdns.org` points at the server and is kept up to date. Caddy gets an HTTPS certificate. Opens ports 80 and 443. |
| **2 · Cloudflare Tunnel** (your domain) | A domain on Cloudflare and a tunnel token from **Zero Trust → Networks → Tunnels** (public hostname → `HTTP` · `caddy:80`) | No open ports at all. Traffic comes in through Cloudflare. |
| **3 · Own domain, direct** | An `A` record pointing at the server (DNS only, not proxied) | Caddy gets an HTTPS certificate. Opens ports 80 and 443. |
| **4 · Private** | Nothing | Nothing public. Use an SSH tunnel: `ssh -N -L 5317:127.0.0.1:5317 you@server`, then open http://127.0.0.1:5317. |

Options 1–3 put a **login** in front of Keeps (a username and password you choose, or a generated one). It's needed: whoever opens the page can act on your Telegram account. The script checks every answer: the DuckDNS token works, the DNS points at this server, ports 80/443 are free, the firewall (ufw/firewalld) is open, and the site answers over HTTPS once it starts. Then it prints the address.

Then, in the browser, sign in to Telegram as in [Quick start](#-quick-start). No `.env` to write on the server either: the web page takes care of it.

**Later:**

```bash
sudo ./deploy/install.sh update
```

| Command | Does |
| --- | --- |
| `sudo ./deploy/install.sh` | Run again to change the address or mode (keeps your data) |
| `… update` | Pull the latest code and rebuild |
| `… status` / `… logs` | What's running, and the logs |
| `… password` | New web login |
| `… restart` / `… stop` | Restart or stop |
| `… uninstall` | Remove the containers; asks separately before erasing data |

Your Telegram session, settings and index live in the Docker volume `keeps_keeps-data`, never in the image or the repo. Deploy settings (tokens, password hash) are in `.deploy/`, owner-only and git-ignored.

**Unattended:** set `KEEPS_MODE` (`duckdns`, `cloudflare`, `domain`, `private`) plus `DUCKDNS_SUBDOMAIN`/`DUCKDNS_TOKEN`, `KEEPS_DOMAIN`, `TUNNEL_TOKEN`, `KEEPS_USER`/`KEEPS_PASSWORD` and `KEEPS_YES=1`, and the script asks nothing.

**By hand** (without the script):

```bash
docker compose up -d --build
```

That runs only Keeps, on `127.0.0.1:5317` of the server. Use the SSH tunnel above, or add your own reverse proxy and list its host name in `ALLOWED_HOSTS`.

## 🔁 How a move works

```
decide → forward to topic → verify → grace window → delete from Saved → confirm delete
```

Before anything is deleted, the copy must pass five checks:

1. Telegram returned an id for every copy.
2. The copy exists in the group.
3. It is in the topic you chose.
4. Text, formatting, file id and size match the original.
5. The "Forwarded from" author is intact.

Any failure stops the move and leaves Saved untouched; the move then shows under **Needs attention**.

**Undo (⌘Z)** at each stage:
- **Before sending:** instant.
- **During the grace window:** the copy is removed from the topic.
- **After the delete:** the message is re-forwarded back into Saved, from its original chat, or from the topic copy if the original is gone.

**Dry run is on until you switch it off.** Click the progress bar at the top and turn off **Dry run** once the copies look right. Moves that are already verified get a fresh grace window, then leave Saved. The choice is remembered.

## ⌨️ Keys

| Key | Action |
| --- | --- |
| `⌘K` / `Ctrl-K` | Search everything; Enter opens a message or chat, or moves the current item to a topic; ⇧↩ opens the full search view |
| `←` `→` / `J` `K` | Previous / next |
| `1`–`9` | Move to a recent topic |
| `↩` | Move to the top suggestion |
| `/` or `⌘F` | Search topics; Enter creates a new one |
| `E` / `S` / `⌫` | Keep in Saved / Skip / Delete |
| `M` | Write a note for the next move |
| `B` | Bookmark (pinned in its topic; a delete sends it to **Review** instead) |
| `X`, Shift-click, ⌘-click | Select |
| `[` / `]` | Select previous / next N |
| `A` | Select everything left from this chat |
| `Space` | Quick Look (full quality for photos and images sent as files) |
| `⌘Z` | Undo |
| `?` | All shortcuts |

Drag the filmstrip to look further ahead. **Oldest first** flips the order. A guided tour runs after the welcome screen and can be replayed from the progress-bar popover.

## 🤖 AI helpers (optional)

Keeps works without AI. With a key, two helpers appear:

- **Ask Groq / Ask AI** (topic panel, and on auto-sort suggestions): suggests which of your topics a message belongs in, or a new, specific topic when none fits. It learns from what you already filed in each topic and from the topic descriptions.
- **Resource notes** (the **Resource** switch above the note box): writes a title, a short description and five tags for a link, file or media message, or tidies a plain note. You can edit it before moving.

Both run only when you press the button, and they only see what Telegram already captured (caption, link preview, file name, and the picture itself), never the live web page.

**Use a provider with a vision model.** Most of a Saved Messages backlog is photos, screenshots and videos with no caption. A vision-capable model reads the picture (and the text in it), so the suggestions and notes are about what the message actually shows, not just its file name.

Any OpenAI-compatible provider works. Set it in **Settings → Configuration**, or in `.env`:

| Provider | `AI_PROVIDER` | Default text / vision model | Notes |
| --- | --- | --- | --- |
| Groq (default) | `groq` | `openai/gpt-oss-120b` / `qwen/qwen3.8-27b` | Free tier: roughly 300 notes a day per key |
| Google Gemini | `gemini` | `gemini-2.5-flash` | Free tier, good with images |
| OpenAI | `openai` | `gpt-4o-mini` | Paid |
| OpenRouter | `openrouter` | `google/gemini-2.5-flash` | Many models behind one key |
| Anything else | any + `AI_BASE_URL` | set `AI_MODEL`, `AI_VISION_MODEL` | Any `/chat/completions` endpoint, including a local one |

```bash
AI_PROVIDER=gemini
AI_API_KEYS="key-one, key-two"   # several keys rotate when one hits its limit
```

Model names change over time; override them with `AI_MODEL` / `AI_VISION_MODEL`. The older `GROQ_API` variable still works.

## ⚙️ Config

You don't need to edit anything by hand: every setting below is in **Settings → Configuration** in the app. They're stored in `.env` (or `/data/.env` in Docker) for you.

| Variable | Default | |
| --- | --- | --- |
| `TG_API_ID`, `TG_API_HASH` | — | From my.telegram.org (or entered on first run) |
| `TARGET_GROUP_ID` | — | Forum supergroup id, `-100…` (set for you when Keeps creates the group) |
| `GRACE_SECONDS` | `120` | Wait between a verified copy and deleting from Saved |
| `WRITE_INTERVAL_MS` | `2000` | Starting gap between writes; adapts to flood waits |
| `DRY_RUN` | on | Starting mode on the very first run only (`0` = live) |
| `DATA_DIR` | `~/.tg-saved-sorter` | Session, index, media cache (2 GB cap) |
| `PORT` | `5317` | Local port, bound to 127.0.0.1 only |
| `HOST` | `127.0.0.1` | Address to listen on (`0.0.0.0` inside Docker) |
| `ALLOWED_HOSTS` | — | Extra host names allowed through a reverse proxy, comma-separated (e.g. `keeps.example.com`) |
| `ENV_FILE` | `./.env` | Where settings are read and saved (`/data/.env` in Docker) |
| `AI_PROVIDER` | `groq` | `groq`, `gemini`, `openai`, `openrouter` |
| `AI_API_KEYS` | — | Optional, comma-separated keys (`GROQ_API` also accepted) |
| `AI_MODEL`, `AI_VISION_MODEL` | per provider | Override the model ids |
| `AI_BASE_URL` | per provider | Any OpenAI-compatible endpoint |

Secrets in Settings are write-only: the screen shows that a key is set (and its last 4 characters), never the key itself. Telegram and pacing changes apply after a restart; AI changes apply at once.

**Forwarding without the sender's name:** in Settings, turn off **Show original sender** and copies arrive as sent by you, with no "Forwarded from" line. The fifth check then confirms the copy carries no sender instead.

The move ledger (a CSV with links to every copy) downloads from the toolbar.

## 🔒 Security

- **Local only:** the server binds to `127.0.0.1` and rejects any request whose Host or Origin isn't itself. No other website in your browser can drive it, and nothing outside your device can reach it. There's no per-visit token, so other programs already running on your device can reach the API, like any local dev server.
- **On a server:** the container listens only on the server's own `127.0.0.1:5317`. The public address goes through Caddy, which adds HTTPS and a login, and Keeps still refuses any Host it wasn't told about (`ALLOWED_HOSTS`). Never publish port 5317 directly.
- **One server per data folder:** a second copy refuses to start, so moves can't run twice.
- **Session file:** `session.sqlite` (mode 600) in the data dir is full access to your account. Never commit or share it. `.env` is owner-only as well.

## 🧑‍💻 Develop

```bash
bun test
```

```bash
bun run typecheck
```

| Path | What |
| --- | --- |
| `server/` | Bun server: Telegram (mtcute), indexer, move pipeline, media cache, Groq |
| `ui/src/` | React 19 interface |
| `landing/` | Single-file landing page (`keeps.src.html` → `build.py` → `keeps.html`) |
| `tests/` | Bun tests |


## 📄 License

MIT
