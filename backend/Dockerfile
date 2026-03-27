# ---- Backend build ----
FROM node:20-alpine AS backend-build
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci
COPY backend .
RUN npx prisma generate && npm run build

# ---- Backend runtime ----
FROM node:20-alpine AS backend
WORKDIR /app
ENV NODE_ENV=production
COPY --from=backend-build /app/package*.json ./
COPY --from=backend-build /app/node_modules ./node_modules
COPY --from=backend-build /app/prisma ./prisma
COPY --from=backend-build /app/dist ./dist
EXPOSE 4000
CMD ["sh", "-c", "npx prisma db push && node dist/index.js"]
