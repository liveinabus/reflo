FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.ts ./
ENV BIND_HOST=0.0.0.0
EXPOSE 8787
USER node
CMD ["node", "server.ts"]
