FROM node:26-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY src ./src
COPY public ./public

RUN mkdir -p /data

ENV PORT=8787
ENV NADI_HOST=0.0.0.0
ENV NADI_DB=/data/nadi.db

EXPOSE 8787

CMD ["node", "src/server/index.ts"]
