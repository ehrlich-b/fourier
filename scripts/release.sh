#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n $(git status --porcelain=v1 --untracked-files=all --ignored -- . ':(exclude)node_modules' ':(exclude)dist') ]]; then
  echo 'Release requires a clean source tree' >&2
  exit 1
fi
source=$(git rev-parse HEAD)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/src"
cp index.html "$stage/"
find src -maxdepth 1 -name '*.js' ! -name 'alltests.js' -exec cp {} "$stage/src/" \;
node - "$stage" "$source" <<'NODE'
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [root, source] = process.argv.slice(2), files = Object.create(null);
function walk(dir, prefix = '') {
  for (const name of fs.readdirSync(dir).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name, full = path.join(dir, name);
    if (fs.lstatSync(full).isDirectory()) walk(full, relative);
    else files[relative] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
}
walk(root);
fs.writeFileSync(path.join(root, 'build.json'), JSON.stringify({source, files}, null, 2) + '\n');
NODE
output=${1:-"$PWD/fourier-$source.tar.gz"}
tar --sort=name --mtime='UTC 1970-01-01' --owner=0 --group=0 --numeric-owner -C "$stage" -cf - . | gzip -n > "$output"
printf '%s\n' "$output"
