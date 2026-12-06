# --- build stage ---------------------------------------------------------
FROM node:22.11.0-alpine3.20 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG REACT_APP_API_URL=http://localhost:5000
ENV REACT_APP_API_URL=$REACT_APP_API_URL
# See frontend/.env.example for why this is disabled for the build step.
ENV DISABLE_ESLINT_PLUGIN=true
RUN npm run build

# --- serve stage -----------------------------------------------------------
FROM nginx:1.27-alpine
COPY --from=build /app/build /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
