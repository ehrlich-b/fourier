#!/usr/bin/env bash
# Publish index.html and src/ as a content-addressed release on the droplet; nginx/DNS live in ~/repos/infra.
# Usage: bash scripts/deploy.sh   (from a clean checkout; prints the previous release for rollback; DRY_RUN=1 packages only)
set -euo pipefail
cd "$(dirname "$0")/.."
test -z "$(git status --porcelain -- index.html src)" || { echo 'index.html or src/ has uncommitted changes' >&2; exit 1; }
stage=$(mktemp -d .deploy-XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/src"
cp index.html "$stage/"
find src -maxdepth 1 -name '*.js' ! -name 'alltests.js' -exec cp {} "$stage/src/" \;
python3 - "$stage" "$(git rev-parse HEAD)" <<'PY'
import hashlib, json, sys
from pathlib import Path
root = Path(sys.argv[1])
files = {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(root.rglob('*')) if p.is_file()}
source = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
(root / 'build.json').write_text(json.dumps({'source': source, 'commit': sys.argv[2], 'files': files}, indent=1, sort_keys=True))
print(source)
PY
source_id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["source"])' "$stage/build.json")
archive="$stage.tar.gz"
tar -czf "$archive" -C "$stage" .
trap 'rm -rf "$stage" "$archive"' EXIT
archive_hash=$(shasum -a 256 "$archive" | cut -d' ' -f1)
if [ "${DRY_RUN:-}" = 1 ]; then tar -tzf "$archive" | sort; echo "dry run: release $source_id"; exit 0; fi
target=root@104.131.94.68
scp -q "$archive" "$target:/tmp/fourier-$source_id.tar.gz"
ssh "$target" bash -s -- "$source_id" "$archive_hash" <<'REMOTE'
set -euo pipefail
source_id=$1
archive=/tmp/fourier-$source_id.tar.gz
printf '%s  %s\n' "$2" "$archive" | sha256sum -c - >/dev/null
destination=/var/www/fourier
if test -e "$destination" && ! test -L "$destination"; then echo 'Existing /var/www/fourier is a directory; preserve it first.' >&2; exit 1; fi
mkdir -p /var/www/fourier-releases
stage=$(mktemp -d /var/www/fourier-releases/.stage-XXXXXXXX)
trap 'rm -rf "$stage"; rm -f "$archive"' EXIT
tar -xzf "$archive" -C "$stage"
python3 - "$stage" "$source_id" <<'PY'
import hashlib, json, sys
from pathlib import Path
root = Path(sys.argv[1]); manifest = json.loads((root / 'build.json').read_text())
assert manifest['source'] == sys.argv[2] and 'index.html' in manifest['files']
for name, expected in manifest['files'].items():
    path = root / name
    assert path.resolve().is_relative_to(root.resolve()) and path.is_file() and not path.is_symlink()
    assert hashlib.sha256(path.read_bytes()).hexdigest() == expected, name
print(f"Verified {len(manifest['files'])} files")
PY
chmod -R u=rwX,go=rX "$stage"
release=/var/www/fourier-releases/$source_id
if test -e "$release"; then cmp "$stage/build.json" "$release/build.json"; else mv "$stage" "$release"; fi
previous=$(readlink "$destination" || true)
next=/var/www/.fourier-$source_id
rm -f "$next"; ln -s "$release" "$next"; mv -Tf "$next" "$destination"
printf 'Published: %s\nPrevious: %s\n' "$release" "${previous:-none}"
REMOTE
