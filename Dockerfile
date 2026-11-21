FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 DB_PATH=/app/data/wedding.sqlite
COPY --chown=node:node package.json package-lock.json server.mjs ./
RUN npm ci --omit=dev
COPY --chown=node:node lib ./lib
COPY --chown=node:node public ./public
COPY --chown=node:node scripts/backup.mjs ./scripts/backup.mjs
COPY --chown=node:node scripts/restore-offsite.mjs ./scripts/restore-offsite.mjs
RUN mkdir -p /app/data /app/backups && chown -R node:node /app/data /app/backups
USER node
EXPOSE 3001
CMD ["node", "server.mjs"]
