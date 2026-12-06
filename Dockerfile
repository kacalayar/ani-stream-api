FROM node:22-alpine AS base
WORKDIR /app

RUN apk upgrade --no-cache && apk add --no-cache ca-certificates

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --include=optional

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --include=optional

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=4000
# Strip global package managers unused at runtime (removes bundled npm/yarn CVEs)
RUN rm -rf /usr/local/lib/node_modules/npm \
    /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm \
    /usr/local/bin/npx \
    /usr/local/bin/corepack \
    /opt/yarn*
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
