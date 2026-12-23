FROM node:22-alpine
WORKDIR /agent
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --chown=node:node agent.mjs commands.mjs order-capture.mjs capture-request.mjs portals.mjs login-fill.mjs dead-tab.mjs light-network.mjs ./
USER node
CMD ["node", "agent.mjs"]
