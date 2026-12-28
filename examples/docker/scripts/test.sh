#!/usr/bin/env bash
# Starts both containers and sends real invoices. Uses the image beleglint-server if there is one, so build it first
# to test the server of this checkout: docker build -t beleglint-server -f apps/server/Dockerfile .
set -euo pipefail
cd "$(dirname "$0")/.."
export APP_PORT=${APP_PORT:-3000}
app=http://127.0.0.1:$APP_PORT
samples=../../apps/docs/public/samples
work=$(mktemp -d)
finish() {
  status=$?
  if [ $status != 0 ]; then docker compose logs; fi
  docker compose down
  rm -r "$work"
  exit $status
}
trap finish EXIT
docker compose up -d --wait

decision() { curl -sS --fail-with-body --data-binary "@$1" "$app/incoming" | jq -r .decision; }
test "$(decision $samples/valid.xml)" = accept
test "$(decision $samples/broken.xml)" = reject
echo "ok valid and invalid invoice"

curl -sS --fail-with-body -o "$work/invoice.pdf" "$app/orders/1001/invoice.pdf"
test "$(curl -sS --fail-with-body --data-binary "@$work/invoice.pdf" "$app/incoming" | jq -c '[.decision, .number, .due]')" = '["accept","RE-2026-1001","1356.60"]'
echo "ok created PDF"

test "$(curl -sS -o /dev/null -w '%{http_code}' --data-binary 'not an invoice' "$app/incoming")" = 422
echo "ok unreadable file: 422"
