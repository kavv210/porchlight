
FROM node:22-bookworm-slim

WORKDIR /app

# Copy backend dependency files.
COPY package*.json ./

# Install Node dependencies.
RUN npm install

# Install Chromium and its system dependencies.
RUN npx playwright install --with-deps chromium

# Copy backend source code.
COPY . .

ENV NODE_ENV=production

EXPOSE 10000

CMD ["node", "server.js"]
