# vimpel

a standalone web chat app for an AI assistant, terminal UI + python backend

## structure

```
vimpel/
├── src/           # TypeScript terminal UI (pi-tui based)
├── backend/       # Python chat server
├── install.sh     # installer for ~/.local
├── package.json   # frontend dependencies & scripts
└── tsconfig.json  # TypeScript config for src/
```

## quick start

```bash
# install globally to ~/.local
./install.sh

# run the TUI
vimpel

# run server only (for debugging)
vimpel server start
vimpel server status
vimpel server logs
```

## development

```bash
# install frontend dependencies
npm run install:frontend

# run backend server
npm run dev:server

# run TUI (in another terminal)
npm run dev:tui
```

## uninstall

```bash
./install.sh --uninstall        # remove app, keep data
./install.sh --purge            # remove app and all data
```

## how it works

- **backend** (`backend/server.py`): Python HTTP server on `http://127.0.0.1:8800`
  - handles chat, tools, file operations, model providers
  - runs as a systemd user service (optional, via install.sh)

- **frontend** (`src/`): TypeScript terminal UI using [pi-tui](https://github.com/earendil-works/pi-tui)
  - connects to backend via REST + SSE
  - renders chat, composer, permissions, plan, receipts, etc.

## requirements

- Python 3.10+
- Node.js 18+
- npm

## config

- `VIMPEL_PORT` — override server port (default 8800)
- `OC_URL` — override backend URL (default http://127.0.0.1:8800)
- Data stored in `~/.local/state/vimpel/`
- Installed to `~/.local/share/vimpel/`
