FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/libre/package.json packages/libre/
COPY server/package.json server/
RUN npm ci --omit=dev
COPY packages ./packages
COPY server ./server
COPY web ./web
ENV STATE_FILE=/data/state.json PORT=8787
EXPOSE 8787
CMD ["npm", "start", "-w", "server"]
