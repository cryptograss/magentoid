# The caverns under magenta, as one container: the game's pages and its server on one port.
#
#   docker build -t magentoid .
#   docker run -p 15100:15100 -e MAGENTA_SAME_ORIGIN=1 -e MAGENTA_URL=http://memory-lane:3000 magentoid
#
# docs/deploying.md says what each setting does, and what has to stand in front of it.
FROM node:22-slim AS build
WORKDIR /game
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The port is fixed when the server is built (vite.config.ts), so it's chosen here.
ARG PORT=15100
RUN PORT=$PORT npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /game
ENV NODE_ENV=production
COPY --from=build /game/node_modules ./node_modules
COPY --from=build /game/dist ./dist
COPY --from=build /game/package.json ./
# It needs no files of its own to write, and no powers: run it as nobody in particular.
USER node
EXPOSE 15100
CMD ["node", "dist/server/server.mjs"]
