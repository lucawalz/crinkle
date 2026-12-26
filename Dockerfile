FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS site
WORKDIR /site
COPY internal/web/site/package.json internal/web/site/package-lock.json ./
RUN npm ci
COPY internal/web/site ./
RUN npm run build

FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd cmd
COPY internal internal
COPY --from=site /site/dist internal/web/site/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/crinkle ./cmd/crinkle

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
LABEL org.opencontainers.image.source="https://github.com/lucawalz/crinkle"
LABEL org.opencontainers.image.licenses="MIT"
COPY LICENSE /licenses/LICENSE
COPY --from=build /out/crinkle /usr/local/bin/crinkle
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/crinkle"]
