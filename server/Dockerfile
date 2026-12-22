FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# Dependencies first, so a code-only change does not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
USER node
EXPOSE 3000
# Settings come from the environment (see deploy/.env.example), not from a file baked into the image.
CMD ["node", "src/index.js"]
