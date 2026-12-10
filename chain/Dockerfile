# Clashy chain services: the sponsor relay (fees, rent, market-data cache, price history), the price crank and the
# venue hedger (markets.json + venues.json are its desk and spot-mint tables).
# One image, two commands (see docker-compose.yml). Keys are never baked in: mount them at /app/chain/.keys or pass
# CLASHY_SPONSOR / CLASHY_AUTHORITY as paths to mounted secret files.
FROM node:24-slim
WORKDIR /app/chain
ENV NODE_NO_WARNINGS=1
COPY chain/package.json chain/package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund && npm cache clean --force
COPY chain/scripts ./scripts
COPY chain/tests/common.ts ./tests/common.ts
COPY chain/markets.json chain/venues.json ./
# The program's IDL from the committed copy the app ships (CI checks it matches `anchor build`), so a fresh clone
# builds without anchor. The services read it at ../target/idl/clashy.json; target/types is only imported as types.
COPY app/src/chain/idl.json ./target/idl/clashy.json
# The geofence's one list and its signed-token check (scripts/geo-gate.ts imports them at ../../app/...)
COPY app/src/data/geo.ts /app/app/src/data/geo.ts
COPY app/api/geo-token.ts /app/app/api/geo-token.ts
RUN mkdir -p .localnet .keys .phoenix .relay && chown -R node:node /app/chain
USER node
EXPOSE 8790
# The commit this image was built from (docker build --build-arg GIT_SHA=$(git rev-parse HEAD)); last, so a new commit
# doesn't invalidate the npm layers. Readable with docker inspect, and as CLASHY_GIT_SHA inside the container.
ARG GIT_SHA=
ENV CLASHY_GIT_SHA=$GIT_SHA
LABEL org.opencontainers.image.revision=$GIT_SHA
CMD ["npx", "tsx", "scripts/sponsor.ts"]
