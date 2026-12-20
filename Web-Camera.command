#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v python3 >/dev/null; then
  exec /usr/bin/open "$PWD/3D-Anything.html"
fi
exec python3 -u web_camera.py
