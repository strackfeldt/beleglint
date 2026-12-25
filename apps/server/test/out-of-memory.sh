#!/usr/bin/env bash
# What the guide promises about the memory limit of the container: when a file uses it up, the server is
# ended and starts again. The first argument is the image.
set -euo pipefail
name=beleglint-out-of-memory
work=$(mktemp -d)
samples=$(dirname "$0")/../../docs/public/samples
trap 'docker rm --force "$name" >/dev/null 2>&1 || true; rm -r "$work"' EXIT

# A PDF of 2 MB that unpacks to 2 GB. The limit of the worker is out of reach on purpose.
node -e '
  const block = require("zlib").deflateRawSync(Buffer.alloc(1 << 20, 32), { finishFlush: 3 }) // ends on a full byte
  const data = Buffer.concat([Buffer.from([0x78, 0x9c]), ...Array(2000).fill(block)])
  const text = (s) => Buffer.from(s.join("\n") + "\n")
  process.stdout.write(Buffer.concat([
    text(["%PDF-1.7", "1 0 obj", "<< /Type /Catalog /Names << /EmbeddedFiles << /Names [(factur-x.xml) 2 0 R] >> >> >>", "endobj",
      "2 0 obj", "<< /Type /Filespec /F (factur-x.xml) /EF << /F 3 0 R >> >>", "endobj",
      "3 0 obj", `<< /Type /EmbeddedFile /Length ${data.length} /Filter /FlateDecode >>`, "stream"]),
    data, text(["", "endstream", "endobj", "trailer", "<< /Root 1 0 R >>", "%%EOF"])]))
' > "$work/bomb.pdf"

docker run -d --name "$name" --restart unless-stopped --read-only --cap-drop ALL --memory 400m --memory-swap 400m \
  -e BELEGLINT_WORKERS=1 -e BELEGLINT_WORKER_MEMORY_MB=8192 -p 127.0.0.1::8080 "$1" >/dev/null
# The port is another one after a restart.
valid() {
  for _ in $(seq 60); do
    if curl -s --max-time 20 --fail --data-binary @"$samples/valid.xml" "http://$(docker port "$name" 8080 2>/dev/null)/v1/validate" | jq -e .valid; then return; fi
    sleep 0.5
  done
}
test "$(valid)" = true
if curl -s --max-time 60 --data-binary @"$work/bomb.pdf" "http://$(docker port "$name" 8080)/v1/validate"; then
  echo "The file did not reach the limit."
  exit 1
fi
test "$(valid)" = true
restarts=$(docker inspect -f '{{.RestartCount}}' "$name")
echo "restarts: $restarts"
test "$restarts" -ge 1
