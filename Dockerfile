# WorkPulse server: Bun + SQLite, serves the API and the built web dashboard on :4000.
FROM oven/bun:1.4.4-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY web/package.json web/
COPY e2e/package.json e2e/
RUN bun install --frozen-lockfile --ignore-scripts

FROM deps AS web
COPY web web
RUN cd web && bun run build

FROM oven/bun:1.4.4-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=4000
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY server server
COPY --from=web /app/web/dist web/dist
RUN mkdir -p /data && chown -R bun:bun /data
USER bun
VOLUME /data
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD bun -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "server/src/index.js"]
