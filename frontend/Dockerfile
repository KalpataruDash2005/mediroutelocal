FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_MAP_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png
ENV VITE_MAP_TILE_URL=$VITE_MAP_TILE_URL
RUN npm run build

FROM nginx:alpine
ARG VITE_MAP_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Allow exactly the configured tile host in the CSP ({s} subdomain templates become a wildcard).
RUN origin=$(printf '%s' "$VITE_MAP_TILE_URL" | sed -E 's#^(https?://[^/]+).*#\1#; s#\{s\}#*#') \
 && sed -i "s#__TILE_ORIGIN__#${origin}#g" /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
