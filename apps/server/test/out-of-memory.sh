#!/usr/bin/env bash
# What the guide promises about the memory limit of the container: when a file would use it up, only
# the worker is ended, and the server goes on. The first argument is the image.
set -euo pipefail
name=beleglint-out-of-memory
work=$(mktemp -d)
samples=$(dirname "$0")/../../docs/public/samples
trap 'docker rm --force "$name" >/dev/null 2>&1 || true; rm -r "$work"' EXIT

# A small PDF whose invoice and other attachment unpack to 95 MB each. beleglint reads that much, but it
# needs more than the container has. The limit of the worker is out of reach on purpose.
node -e '
  const root = "CrossIndustryInvoice"
  const data = require("zlib").deflateSync(Buffer.concat([Buffer.from(`<${root} xmlns="urn:un:unece:uncefact:data:standard:${root}:100">`), Buffer.alloc(95 << 20, 32), Buffer.from(`</${root}>`)]))
  const text = (...s) => Buffer.from(s.join("\n") + "\n")
  const stream = (n) => [text(`${n} 0 obj`, `<< /Type /EmbeddedFile /Length ${data.length} /Filter /FlateDecode >>`, "stream"), data, text("", "endstream", "endobj")]
  process.stdout.write(Buffer.concat([
    text("%PDF-1.7", "1 0 obj", "<< /Type /Catalog /Pages 2 0 R /AF [3 0 R 4 0 R] >>", "endobj", "2 0 obj", "<< /Type /Pages /Kids [] /Count 0 >>", "endobj",
      "3 0 obj", "<< /Type /Filespec /F (plan.bin) /EF << /F 5 0 R >> >>", "endobj",
      "4 0 obj", "<< /Type /Filespec /F (factur-x.xml) /EF << /F 6 0 R >> >>", "endobj"),
    ...stream(5), ...stream(6), text("trailer", "<< /Root 1 0 R >>", "%%EOF")]))
' > "$work/large.pdf"

docker run -d --name "$name" --restart unless-stopped --read-only --cap-drop ALL --memory 400m --memory-swap 400m \
  --health-interval 200ms --health-start-interval 200ms -e BELEGLINT_WORKERS=1 -e BELEGLINT_WORKER_MEMORY_MB=8192 -p 127.0.0.1::8080 "$1" >/dev/null
# While the worker is replaced, it may take a moment.
valid() {
  for _ in $(seq 60); do
    if curl -s --max-time 20 --fail --data-binary @"$samples/valid.xml" "http://$(docker port "$name" 8080 2>/dev/null)/v1/validate" | jq -e .valid; then return; fi
    sleep 0.5
  done
}
test "$(valid)" = true
# Docker starts a process in the container for each health check. If one of them asks for memory at the limit, Linux
# ends the server as soon as the worker is gone. So the server must end the worker before that, every time.
for _ in 1 2 3 4 5; do
  curl -sS --max-time 60 -o "$work/answer" --data-binary @"$work/large.pdf" "http://$(docker port "$name" 8080)/v1/validate"
  head -c 500 "$work/answer"
  echo
  jq -e '.error.code == "limit-exceeded"' "$work/answer" >/dev/null
  test "$(valid)" = true
done
docker inspect -f 'restarts: {{.RestartCount}}, Linux had to end a process: {{.State.OOMKilled}}' "$name"
test "$(docker inspect -f '{{.RestartCount}}' "$name")" = 0
