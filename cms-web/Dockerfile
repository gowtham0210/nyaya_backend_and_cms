# Nyaya Kural CMS (React), served as static files by nginx.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Public address of the backend, as the admin's browser reaches it. It is written into the built files, so a
# different address needs a new build. Not a secret. Example: https://api.example.com/api/v1
ARG VITE_API_BASE_URL
RUN test -n "$VITE_API_BASE_URL" || { echo "Build argument VITE_API_BASE_URL is required"; exit 1; }
RUN VITE_API_BASE_URL="$VITE_API_BASE_URL" npm run build

# Runs as a normal user (not root) and listens on 8080.
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=2s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/"]
