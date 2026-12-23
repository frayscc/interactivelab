# syntax=docker/dockerfile:1

# Stage 1: Build TypeScript + Vite production static bundle natively on build host
FROM --platform=$BUILDPLATFORM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public

ARG VITE_CLASSROOM_TEST=0
RUN npm run build

# Stage 2: Lightweight Nginx static server for classroom / school server deployment
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
