#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-} == --remote ]]; then
  shift
  archive=$(mktemp)
  trap 'rm -f "$archive"' EXIT
  cat > "$archive"
  bash "$0" "$archive" --root /var/www "$@"
  exit
fi
if (( $# == 0 )); then echo 'Usage: deploy.sh RELEASE.tar.gz [--dry-run] [--root DIR]' >&2; exit 1; fi
archive=$1; shift
dry=0; root=
while (( $# )); do
  case "$1" in
    --dry-run) dry=1; shift ;;
    --root) root=${2:?missing root}; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done
if [[ -z $root ]]; then
  encoded=$(base64 -w0 "$0")
  flags=(); (( dry )) && flags+=(--dry-run)
  ssh root@104.131.94.68 "s=\$(mktemp); trap 'rm -f \"\$s\"' EXIT; printf %s '$encoded' | base64 -d > \"\$s\"; bash \"\$s\" --remote ${flags[*]}" < "$archive"
  exit
fi
[[ ! -e "$root/fourier.ehrlich.dev" || -d "$root/fourier.ehrlich.dev" || -L "$root/fourier.ehrlich.dev" ]] || { echo 'document root is not a directory or symlink' >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
tar -xzf "$archive" -C "$stage" --no-same-owner --no-same-permissions
source=$(node - "$stage" <<'NODE'
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = process.argv[2], manifest = JSON.parse(fs.readFileSync(path.join(root, 'build.json')));
if (!/^[a-f0-9]{40}$/.test(manifest.source) || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) throw Error('invalid manifest');
const found = Object.create(null);
function walk(dir, prefix = '') {
  for (const name of fs.readdirSync(dir)) {
    const relative = prefix ? `${prefix}/${name}` : name, full = path.join(dir, name), stat = fs.lstatSync(full);
    if (stat.isDirectory()) walk(full, relative);
    else if (!stat.isFile()) throw Error('invalid archive entry');
    else if (relative !== 'build.json') found[relative] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
}
walk(root);
if (JSON.stringify(Object.keys(found).sort()) !== JSON.stringify(Object.keys(manifest.files).sort()) || Object.keys(found).some(k => found[k] !== manifest.files[k])) throw Error('checksum mismatch');
console.log(manifest.source);
NODE
)
if (( dry )); then echo "Would deploy $source to $root/fourier.ehrlich.dev"; exit; fi
mkdir -p "$root/fourier-releases"
chmod a+x "$root/fourier-releases"
target="$root/fourier-releases/$source"
if [[ -e $target || -L $target ]]; then
  diff -qr "$stage" "$target" >/dev/null || { echo 'existing release differs' >&2; exit 1; }
else
  cp -R "$stage" "$target"
fi
chmod -R a+rX "$target"
link="$root/.fourier-$$"
trap 'rm -rf "$stage"; rm -f "$link"' EXIT
ln -s "fourier-releases/$source" "$link"
if [[ -d "$root/fourier.ehrlich.dev" && ! -L "$root/fourier.ehrlich.dev" ]]; then
  backup="$root/fourier-releases/previous-$(date +%s)-$$"
  mv "$root/fourier.ehrlich.dev" "$backup"
  if ! mv -Tf "$link" "$root/fourier.ehrlich.dev"; then
    mv "$backup" "$root/fourier.ehrlich.dev"
    exit 1
  fi
else
  mv -Tf "$link" "$root/fourier.ehrlich.dev"
fi
echo "Deployed $source"
