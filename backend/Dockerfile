# Nyaya Kural backend (Express API).
# Node 24.7 or newer is required: passwords use Node's built-in crypto.argon2.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-alpine
ENV NODE_ENV=production PORT=5000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
USER node
EXPOSE 5000
# Healthy = the API answers, the database is reachable and its schema is complete.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>r.json()).then(b=>process.exit(b.data.status==='ok'&&b.data.database==='up'?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "src/server.js"]
