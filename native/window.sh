#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -x .build/tracker ] || [ Tracker.swift -nt .build/tracker ] || [ Info.plist -nt .build/tracker ]; then
  sh build.sh
fi
if [ ! -x .build/window ] || [ Window.swift -nt .build/window ] || [ Info.plist -nt .build/window ]; then
  xcrun swiftc -swift-version 5 -O -module-cache-path .build/modules Window.swift \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist \
    -o .build/window
fi
if [ "${1:-}" = --build-only ]; then exit 0; fi
exec .build/window
