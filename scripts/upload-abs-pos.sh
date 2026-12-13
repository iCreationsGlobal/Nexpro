#!/usr/bin/env bash
#
# upload-abs-pos.sh
#
# Put the ABS POS installer on the ABS API server, so africanbusinesssuite.com/download/abs-pos
# serves it from ABS's own domain (GET /api/public/pos/download). Run it after building the
# installer with `npm run dist:win` (and `npm run dist:win32` for old 32-bit PCs) in pos-desktop/.
#
# It sends the installer(s) and latest.json over one SSH connection (one password prompt).
# latest.json is swapped in last, so the website never points at a half-uploaded file.
#
# Usage (from the repo root on your laptop):
#   ./scripts/upload-abs-pos.sh               # upload the installer for pos-desktop's version
#   ./scripts/upload-abs-pos.sh --with-key    # also put the licence private key in the API's .env
#                                             # (only if it is not there yet) and restart the API
#
# Environment:
#   CONTABO_HOST        Default: root@62.169.22.3
#   CONTABO_SSH_OPTS    Extra ssh options
#   ABS_POS_REMOTE_DIR  Where installers live on the server (default: ~/abs-pos-downloads,
#                       which is the API's default ABS_POS_DOWNLOAD_DIR)
#   NEXPRO_REPO_ROOT    Nexpro checkout on the server (default: ~/nexpro)
#
set -euo pipefail

CONTABO_HOST="${CONTABO_HOST:-root@62.169.22.3}"
REMOTE_DIR="${ABS_POS_REMOTE_DIR:-abs-pos-downloads}"
REMOTE_REPO="${NEXPRO_REPO_ROOT:-nexpro}"
WITH_KEY=0

for arg in "$@"; do
  case "$arg" in
    --with-key) WITH_KEY=1 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 1 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
POS="$ROOT/pos-desktop"
VERSION="$(node -p "require('$POS/package.json').version")"
X64="ABS-POS-Setup-$VERSION-x64.exe"
IA32="ABS-POS-Setup-$VERSION-ia32.exe"

[[ -f "$POS/release/$X64" ]] || {
  echo "No $X64 in pos-desktop/release. Build it first: cd pos-desktop && npm run dist:win" >&2
  exit 1
}

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
entry() { printf '{ "file": "%s", "sha256": "%s" }' "$1" "$(sha "$POS/release/$1")"; }

FILES=("$X64")
ln "$POS/release/$X64" "$STAGE/$X64" 2>/dev/null || cp "$POS/release/$X64" "$STAGE/$X64"
X64_JSON="$(entry "$X64")"
IA32_JSON="null"
if [[ -f "$POS/release/$IA32" ]]; then
  FILES+=("$IA32")
  ln "$POS/release/$IA32" "$STAGE/$IA32" 2>/dev/null || cp "$POS/release/$IA32" "$STAGE/$IA32"
  IA32_JSON="$(entry "$IA32")"
fi

cat > "$STAGE/latest.json.new" <<JSON
{
  "version": "$VERSION",
  "uploadedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "files": { "x64": $X64_JSON, "ia32": $IA32_JSON }
}
JSON
FILES+=("latest.json.new")

if [[ "$WITH_KEY" == 1 ]]; then
  KEY_FILE="$POS/tools/licence-private-key.txt"
  [[ -f "$KEY_FILE" ]] || { echo "No private key at pos-desktop/tools/licence-private-key.txt (see pos-desktop/README.md)." >&2; exit 1; }
  (umask 077 && tr -d '[:space:]' < "$KEY_FILE" > "$STAGE/.pos-key")
  FILES+=(".pos-key")
fi

echo "Uploading ABS POS $VERSION to $CONTABO_HOST:~/$REMOTE_DIR"
for f in "${FILES[@]}"; do [[ "$f" == .pos-key ]] || echo "  $f"; done
[[ "$WITH_KEY" == 1 ]] && echo "  (and the licence private key, for the API's .env)"
echo "You will be asked for the server password once."

# What runs on the server. The files arrive on its stdin as a tar stream; the script itself travels
# in the command line (base64), so one SSH connection does it all.
REMOTE_SCRIPT=""
read -r -d '' REMOTE_SCRIPT <<'REMOTE' || true
set -euo pipefail
cd ~
mkdir -p "$REMOTE_DIR"
cd "$REMOTE_DIR"
tar -xf -
mv latest.json.new latest.json

# Drop installers latest.json no longer names (a download already running keeps reading its file).
for f in ABS-POS-Setup-*.exe; do
  [[ -e "$f" ]] || continue
  grep -q "\"$f\"" latest.json || rm -f "$f"
done

if [[ -f .pos-key ]]; then
  KEY="$(cat .pos-key)"
  rm -f .pos-key
  ENV_FILE=~/"$REMOTE_REPO/Backend/.env"
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "!! $ENV_FILE not found; the key was NOT added." >&2
  elif grep -q '^POS_LICENCE_PRIVATE_KEY=' "$ENV_FILE"; then
    if grep -qx "POS_LICENCE_PRIVATE_KEY=$KEY" "$ENV_FILE"; then
      echo "The licence key is already in the API's .env."
    else
      echo "!! The API's .env already has a DIFFERENT POS_LICENCE_PRIVATE_KEY. Left it alone; check it by hand." >&2
    fi
  else
    printf '\n# ABS POS licence codes (added by upload-abs-pos.sh)\nPOS_LICENCE_PRIVATE_KEY=%s\n' "$KEY" >> "$ENV_FILE"
    echo "Added the licence key to the API's .env. Restarting the API..."
    systemctl restart nexpro-backend && echo "API restarted."
  fi
fi

echo "On the server now, in $(pwd):"
ls -la
REMOTE
B64="$(printf '%s\n' "$REMOTE_SCRIPT" | base64 | tr -d '\n')"

# shellcheck disable=SC2086
tar -C "$STAGE" -chf - "${FILES[@]}" | ssh ${CONTABO_SSH_OPTS:-} \
  -o PreferredAuthentications=password,keyboard-interactive \
  -o PubkeyAuthentication=no \
  -o NumberOfPasswordPrompts=1 \
  -o StrictHostKeyChecking=accept-new \
  "$CONTABO_HOST" \
  "REMOTE_DIR='$REMOTE_DIR' REMOTE_REPO='$REMOTE_REPO' bash -c \"\$(echo $B64 | base64 -d)\""

echo
echo "Done. Check: curl -sS https://api.africanbusinesssuite.com/api/public/pos/info"
