# Playwright image ships Chromium + all system deps; version matches package.json.
FROM mcr.microsoft.com/playwright:v1.60.0-noble
WORKDIR /app
ENV NODE_ENV=production HEADLESS=true PORT=3000 HOST=0.0.0.0 TZ=Asia/Kolkata
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY targets.json ./
RUN mkdir -p storage logs && chown -R pwuser:pwuser /app
USER pwuser
EXPOSE 3000
CMD ["node", "src/server.js"]
