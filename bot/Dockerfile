# ClashyBot image. Build from the repo root: docker build -f bot/Dockerfile -t clashy-bot .
FROM node:24-slim
WORKDIR /app/bot
ENV NODE_NO_WARNINGS=1 CLASHY_BOT_DATA=/data CLASHY_IDL=/app/idl/clashy.json
COPY bot/package.json bot/package-lock.json bot/.npmrc ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY bot/src ./src
# The committed IDL (byte-identical to the anchor build output, which is gitignored).
COPY app/src/chain/idl.json /app/idl/clashy.json
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node", "src/main.ts"]
