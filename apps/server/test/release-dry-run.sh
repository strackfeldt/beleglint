#!/usr/bin/env bash
# Runs release.mjs with the real image, a registry on this computer and a pretended GitHub. Publishes nothing.
# Needs Docker, and the free ports 5055 and 5056.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
registry=beleglint-release-registry
builder=beleglint-release-builder
finish() {
  if [ -n "$github" ]; then kill "$github" 2>/dev/null || true; fi
  docker rm --force --volumes "$registry" >/dev/null 2>&1 || true
  docker buildx rm "$builder" >/dev/null 2>&1 || true
  rm -r "$work"
}
github=
trap finish EXIT

docker run -d --name "$registry" -p 127.0.0.1:5055:5000 registry:3 >/dev/null
docker buildx create --name "$builder" --driver-opt network=host >/dev/null
# The first attempt to publish the draft fails.
node test/helpers/github.ts 5056 PATCH &
github=$!
for url in http://127.0.0.1:5055/v2/ http://127.0.0.1:5056/state; do
  curl -sS --fail --retry 30 --retry-delay 1 --retry-all-errors -o /dev/null "$url" 2>/dev/null
done

# A copy, because the version of the checkout is still 0.0.0
git -C ../.. ls-files -z --cached --others --exclude-standard | (cd ../.. && xargs -0 cp --parents -t "$work")
app=$work/apps/server
commit() { git -C "$work" add --all && git -C "$work" -c user.name=test -c user.email=test@example.org -c commit.gpgsign=false commit --quiet --message "$1"; }
git -C "$work" init --quiet
version() {
  jq --arg v "$1" '.version = $v' package.json > "$app/package.json"
  printf '# @beleglint/server\n\n## %s\n\n- Dry run\n' "$1" > "$app/CHANGELOG.md"
  commit "$1"
}
export BUILDX_BUILDER=$builder IMAGE=localhost:5055/beleglint-server GITHUB_API_URL=http://127.0.0.1:5056 GITHUB_REPOSITORY=a/b GH_TOKEN=none
digest() { docker buildx imagetools inspect "$IMAGE:$1" --format '{{.Manifest.Digest}}'; }
check() { if [ "$2" != "$3" ]; then echo "$1: $2 instead of $3"; exit 1; fi; }

version 1.2.0
if node "$app/release.mjs"; then echo "the first run should have failed"; exit 1; fi
first=$(digest 1.2.0)
check "drafts" "$(curl -s "$GITHUB_API_URL/state" | jq '[.[] | select(.draft)] | length')" 1
echo "// changed" >> "$app/src/main.ts" # another build would give another image
commit later
node "$app/release.mjs"
check "the continued version" "$(digest 1.2.0)" "$first"
check "latest" "$(digest latest)" "$first"
check "platforms" "$(docker buildx imagetools inspect "$IMAGE:1.2.0" --raw | jq -r '[.manifests[].platform | select(.os == "linux") | .architecture] | sort | join(" ")')" "amd64 arm64"

version 1.1.9
node "$app/release.mjs"
check "latest after an older version" "$(digest latest)" "$first"
if [ "$(digest 1.1.9)" = "$first" ]; then echo "1.1.9 is the image of 1.2.0"; exit 1; fi
check "drafts" "$(curl -s "$GITHUB_API_URL/state" | jq '[.[] | select(.draft)] | length')" 0
echo "The dry run passed."
