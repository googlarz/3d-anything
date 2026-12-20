#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec sh native/window.sh
