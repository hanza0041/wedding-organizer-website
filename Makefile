# Cross-platform recipes: Node handles subprocesses and .env on Windows/macOS/Linux.
.PHONY: help env start stop logs run server dev test browser-check backup docker-check docker-up docker-down docker-logs docker-backup docker-tunnel share up cloudflare quick tunnel named tunnel-login tunnel-create tunnel-dns tunnel-config

help:
	@node scripts/run.mjs help

env:
	@node -e "const fs = require('node:fs'); try { fs.copyFileSync('.env.example', '.env', fs.constants.COPYFILE_EXCL); console.log('Created .env from .env.example'); } catch (err) { if (err.code !== 'EEXIST') throw err; }"

start: env
	docker compose up -d --build app

stop:
	docker compose --profile tunnel down

logs:
	docker compose --profile tunnel logs --tail=100 -f

run: server
server:
	node scripts/run.mjs server

dev:
	node --watch server.mjs

test:
	node --test test/*.test.mjs

browser-check:
	node scripts/browser-check.mjs

backup:
	node scripts/backup.mjs

docker-up: start

docker-down: stop

docker-logs: logs

docker-check:
	node scripts/docker-check.mjs

docker-backup:
	docker compose exec --user root app node scripts/backup.mjs

docker-tunnel: env
	docker compose --profile tunnel up -d --build app cloudflared

# Share an already-running local app in the background and print its URL.
share: quick
up: quick
cloudflare: quick
quick:
	node scripts/run.mjs quick

# Starts server + fixed-hostname Tunnel (token in .env, or local config).
tunnel: named
named:
	node scripts/run.mjs named

.PHONY: tunnel-stop tunnel-status
tunnel-stop:
	@node scripts/run.mjs tunnel-stop

tunnel-status:
	@node scripts/run.mjs tunnel-status

# Optional locally-managed tunnel setup. Read README.md before running.
tunnel-login:
	cloudflared tunnel login

tunnel-create:
	node scripts/run.mjs create

tunnel-dns:
	node scripts/run.mjs dns

tunnel-config:
	node scripts/run.mjs configure
