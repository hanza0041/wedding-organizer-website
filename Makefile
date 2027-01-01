# OrganizeWedding (ever after.) — cross-platform Makefile.
# Recipes delegate to Node so they behave the same on Windows, macOS and Linux.
# Requires Node.js 24+ and `npm install`. Tunnel targets also need `cloudflared` in PATH.

.DEFAULT_GOAL := help
PORT ?= 3001

.PHONY: help env dev run server start start-local stop status logs cf-setup tunnel share quick up cloudflare named \
        tunnel-stop tunnel-status notify notify-start notify-stop notify-on notify-off notify-status \
        test browser-check backup clean \
        docker-up docker-down docker-logs docker-backup docker-tunnel docker-check \
        tunnel-login tunnel-create tunnel-dns tunnel-config

help:            ## Show available commands
	@node scripts/run.mjs help

env:             ## Create .env from .env.example if missing
	@node scripts/run.mjs env

dev:             ## Run the planner server in watch mode (foreground)
	node --watch server.mjs

run: server
server:          ## Run the planner server in the foreground
	node scripts/run.mjs server

start: env       ## Start app + Cloudflare tunnel (https://goosehat.com/organizeWedding) and alert LINE
	node scripts/dev-service.mjs tunnel $(PORT)

start-local: env ## Start only the local app in the background (http://127.0.0.1:3001/organizeWedding/)
	node scripts/dev-service.mjs start $(PORT)

stop:            ## Stop the app and the tunnel (and alert LINE)
	node scripts/dev-service.mjs stop

status:          ## Show background service, tunnel and security guard status
	node scripts/dev-service.mjs status $(PORT)

logs:            ## Show the tunnel and app logs
	@node scripts/run.mjs logs

cf-setup: env    ## One-time Cloudflare login + DNS setup for goosehat.com/organizeWedding
	node scripts/cf-setup.mjs

tunnel: start    ## Alias for start (app + Cloudflare tunnel)
share: start     ## Alias for start (app + Cloudflare tunnel)
up: start        ## Alias for start (app + Cloudflare tunnel)
cloudflare: start ## Alias for start (app + Cloudflare tunnel)

quick: env       ## Start a temporary trycloudflare.com/organizeWedding quick tunnel
	node scripts/dev-service.mjs quick $(PORT)

tunnel-stop:     ## Stop only the tunnel
	node scripts/dev-service.mjs stop-tunnel

tunnel-status:   ## Show tunnel status
	node scripts/dev-service.mjs status $(PORT)

notify:          ## Send a manual LINE message: make notify MESSAGE="..."
	@node scripts/notify.mjs "$(MESSAGE)"

notify-start: env ## Enable LINE notifications for make start / make stop
	@node scripts/notify.mjs start

notify-stop: env  ## Pause/disable LINE notifications (security alerts stay active)
	@node scripts/notify.mjs stop

notify-on: notify-start  ## Alias for notify-start
notify-off: notify-stop  ## Alias for notify-stop

notify-status:    ## Show LINE notification status and connected LINE OA bot
	@node scripts/notify.mjs status

test:            ## Run syntax checks and all unit/integration tests
	node scripts/check.mjs

browser-check:   ## Run headless browser verification
	node scripts/browser-check.mjs

backup:          ## Snapshot the local SQLite database
	node scripts/backup.mjs

clean:           ## Remove temporary runtime state (.run) without touching data/ or backups/
	@node scripts/run.mjs clean

# Docker Compose lifecycle (optional alternative to local Node service)
docker-up: env
	docker compose up -d --build app

docker-down:
	docker compose --profile tunnel down

docker-logs:
	docker compose --profile tunnel logs --tail=100 -f

docker-check:
	node scripts/docker-check.mjs

docker-backup:
	docker compose exec --user root app node scripts/backup.mjs

docker-tunnel: env
	docker compose --profile tunnel up -d --build app cloudflared

# Legacy locally-managed tunnel commands (kept for backward compatibility)
named:
	node scripts/run.mjs named

tunnel-login:
	cloudflared tunnel login

tunnel-create:
	node scripts/run.mjs create

tunnel-dns:
	node scripts/run.mjs dns

tunnel-config:
	node scripts/run.mjs configure
