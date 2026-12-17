FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /srv/app
COPY *.js ./

USER node
EXPOSE 8000
CMD ["node", "server.js"]
