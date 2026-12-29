#!/bin/sh
# npm can install Chat Studio on a computer without Bun, so this says what is missing.
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
app=$(cd "$(dirname "$self")/.." && pwd)

# Only a login uses this: it starts the server itself, and the system can stop it.
run=cli
if [ "$1" = --server ]; then
  run=server
  shift
fi

for bun in "$(command -v bun)" "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun /home/linuxbrew/.linuxbrew/bin/bun; do
  [ -x "$bun" ] || continue
  if "$bun" -e 'process.exit(Bun.semver.satisfies(Bun.version, ">=__BUN__") ? 0 : 1)'; then
    exec "$bun" "$app/dist/$run.js" "$@"
  fi
  old=$bun
done

if [ -n "$old" ]; then
  echo "Chat Studio needs Bun __BUN__ or later, and $old is older." >&2
  echo "Update it with “bun upgrade” or “brew upgrade bun”, then try again." >&2
else
  echo "Chat Studio needs Bun, and it was not found." >&2
  echo "Install it with “brew install oven-sh/bun/bun” or from https://bun.com, then try again." >&2
fi
exit 1
