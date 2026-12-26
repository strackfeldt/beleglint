#!/usr/bin/env bash
# Peppol in the container, as the guide describes it: get the rules of OpenPeppol, then mount them read-only.
# They are not in this repository, so this downloads them. The first argument is the image.
set -euo pipefail
name=beleglint-peppol
work=$(mktemp -d)
sample=$(dirname "$0")/../../docs/public/samples/valid.xml
trap 'docker rm --force "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

mkdir "$work/peppol-rules"
download() { docker run --rm --user "$(id -u)" -v "$work/peppol-rules:/rules" "$1" node_modules/beleglint/dist/cli.js --peppol /rules --download; }
for wait in 5 20 0; do
  if download "$1"; then break; fi
  test "$wait" != 0
  sleep "$wait"
done

start() {
  docker run -d --name "$name" --read-only --cap-drop ALL -e BELEGLINT_PEPPOL_RULES=/rules -v "$1:/rules:ro" -p 127.0.0.1::8080 "$2" >/dev/null
}

# An empty directory: it ends and says why.
mkdir "$work/empty"
start "$work/empty" "$1"
test "$(docker wait "$name")" = 1
docker logs "$name" 2>&1 | grep -F 'no PEPPOL-EN16931-UBL.sch in "/rules"'
docker rm "$name" >/dev/null

start "$work/peppol-rules" "$1"
url=http://$(docker port "$name" 8080)
curl -s --retry 60 --retry-delay 1 --retry-all-errors --fail "$url/health" >/dev/null
docker logs "$name"

# The sample as a Peppol invoice. Peppol has no scheme for e-mail addresses.
sed -E 's|(<cbc:CustomizationID>)[^<]*|\1urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0|; s|schemeID="EM">[^<]*|schemeID="9930">DE123456789|' "$sample" > "$work/valid.xml"
sed 's/schemeID="9930"/schemeID="EM"/' "$work/valid.xml" > "$work/wrong.xml"
check() { curl -sS --fail-with-body --data-binary "@$work/$1.xml" "$url/v1/validate?date=$2" | jq -c '[.valid, .complete, .ruleSet.version, ([.findings[] | select(.severity == "error") | .ruleId] | unique)]'; }
expect() { if [ "$1" != "$2" ]; then echo "expected $2, got $1"; exit 1; fi; }
expect "$(check valid 2027-02-21)" '[true,true,"3.0.22",[]]'
expect "$(check valid 2027-02-22)" '[true,true,"3.1.0",[]]'
expect "$(check wrong 2027-02-22)" '[false,true,"3.1.0",["PEPPOL-EN16931-CL008"]]'
echo "Peppol works in the container."
