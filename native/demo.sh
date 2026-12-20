#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app=3D-Anything.app/Contents
mkdir -p "$app/MacOS" "$app/Resources" native/.build
# Compile only scene generation. The app has no dependency on a web build.
node_modules/.bin/tsc src/scenes.ts --types @webgpu/types --strict --target ES2022 --module NodeNext --outDir native/.build
node --input-type=module <<'JS'
import { scene } from "./native/.build/scenes.js";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const seen = new Set(), meshes = [];
for (let i = 0; i < 5; i++) {
    const mesh = scene(i);
    const digest = createHash("sha256").update(mesh).digest("hex");
    if (!mesh.length || mesh.length % 18 || !mesh.every(Number.isFinite) || seen.has(digest)) {
        throw new Error("Missing, invalid or duplicate mesh " + i);
    }
    seen.add(digest);
    meshes.push(mesh);
}
meshes.forEach((mesh, i) => writeFileSync("3D-Anything.app/Contents/Resources/mesh" + i + ".bin", mesh));
JS
sh native/build.sh
cp native/.build/tracker "$app/MacOS/"
sed -e 's/local.tracker/local.demo/' -e 's/3D Anything Tracker/3D Anything/' \
  -e 's@</dict>@<key>CFBundleExecutable</key><string>3D-Anything</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string></dict>@' \
  native/Info.plist > "$app/Info.plist"
xcrun swiftc -swift-version 5 -O -module-cache-path native/.build/modules native/Demo.swift -o "$app/MacOS/3D-Anything"
codesign --force -s - ./3D-Anything.app
codesign --verify --deep --strict ./3D-Anything.app
"$app/MacOS/3D-Anything" --self-test
