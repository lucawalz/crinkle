FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/reels cmd/reels
COPY internal/reels internal/reels
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/reels ./cmd/reels
RUN CGO_ENABLED=0 go test -c -o /out/reels.test ./internal/reels

FROM python:3.14-alpine@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193 AS tools
RUN apk add --no-cache ffmpeg
COPY cmd/reels/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --no-compile --require-hashes --only-binary :all: -r /tmp/requirements.txt
ENV PYTHONDONTWRITEBYTECODE=1
USER 65532:65532

FROM tools AS test
COPY --from=build /out/reels.test /usr/local/bin/reels.test
RUN reels.test -test.v >/tmp/result 2>&1 || { cat /tmp/result; exit 1; }; ! grep SKIP /tmp/result

FROM tools
LABEL org.opencontainers.image.source="https://github.com/lucawalz/crinkle"
LABEL org.opencontainers.image.licenses="MIT"
COPY LICENSE /licenses/LICENSE
COPY --from=build /out/reels /usr/local/bin/reels
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/reels"]
