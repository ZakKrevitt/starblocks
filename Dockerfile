FROM node:24-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/dist/app/index.html /app/dist/app/server.mjs ./
ENV HOST=0.0.0.0
ENV PORT=8080
ENV STARBLOCKS_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8080
CMD ["node", "server.mjs"]
