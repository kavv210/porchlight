
FROM node:22-bookworm-slim

WORKDIR /app

# Install tools required to compile better-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Install Node dependencies
COPY package*.json ./
RUN npm install

# Install Chromium and its system dependencies
RUN npx playwright install --with-deps chromium

# Copy backend source code
COPY . .

ENV NODE_ENV=production

EXPOSE 10000

CMD ["node", "server.js"]
