# SBPDCL PMS API — production image (linux/arm64 for AWS Graviton)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY db ./db
RUN npx tsc -p . --outDir dist --rootDir . && cp -r db/migrations dist/db/migrations

FROM node:22-alpine
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
# Apply pending migrations, then start the API
CMD ["sh", "-c", "node dist/db/migrate.js && exec node dist/src/index.js"]
