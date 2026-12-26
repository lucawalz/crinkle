postgres := "postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5"
site := "internal/web/site"

check: test site
    go vet ./...
    golangci-lint run
    actionlint
    zizmor --min-severity medium .

test:
    #!/usr/bin/env bash
    set -euo pipefail
    container=$(docker run --rm -d -e POSTGRES_PASSWORD=test -p 127.0.0.1::5432 {{postgres}})
    trap 'docker stop "$container" >/dev/null' EXIT
    until docker exec "$container" pg_isready -q -h 127.0.0.1; do sleep 0.2; done
    address=$(docker port "$container" 5432/tcp)
    TEST_DATABASE_URL="postgres://postgres:test@$address/postgres" go test -race ./...

site:
    cd {{site}} && npm ci && npm run lint && npm test && npm run build

image:
    docker build -t crinkle:local .
