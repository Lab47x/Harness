#!/usr/bin/env bash
# Run natively with Go 1.26+ and a native Wails toolchain.
# A Windows build can also be prepared with GOOS=windows GOARCH=amd64.
set -euo pipefail
cd "$(dirname "$0")"
platform="$(go env GOOS)"
arch="$(go env GOARCH)"
if [[ "$arch" == amd64 ]]; then arch=x64; fi
version="$(awk -F'"' '/^[[:space:]]*"version"[[:space:]]*:/ { print $4; exit }' package.json)"
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[[:alnum:]]+(\.[[:alnum:]]+)*)?$ ]]; then
  echo "Expected a release version in package.json." >&2
  exit 1
fi
if [[ "${GITHUB_REF_TYPE:-}" == tag && "${GITHUB_REF_NAME:-}" != "v$version" ]]; then
  echo "Build tag must match v$version in package.json." >&2
  exit 1
fi
prefix="Harness-v$version"
tags=desktop,production
ldflags="-s -w"
test -s web/icons.js
test -s extension/manifest.json
test -s LICENSE || { echo "Missing release licence (LICENSE)." >&2; exit 1; }
mkdir -p dist
destination="$PWD/dist"
work="$(mktemp -d "${TMPDIR:-/tmp}/harness-build.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
stage="$work/package"
mkdir "$stage"
cp -R extension "$stage/extension"
cp web/THIRD_PARTY.txt "$stage/"
cp packaging/GO_NOTICES.txt "$stage/"
cp README.md GLOSSARY.md LICENSE "$stage/"
cp -R docs "$stage/"
find "$stage" -type f -name .DS_Store -delete
if [[ -n "$(find "$stage" \( -type l -o -name '.env*' -o -name '*.pem' -o -name '*.key' \) -print -quit)" ]]; then
  echo "Unexpected link or sensitive file in package inputs." >&2
  exit 1
fi
printf 'Harness %s\n' "$version" > "$stage/VERSION.txt"
compile() {
  go build -trimpath -buildvcs=false -tags "$tags" -ldflags "$ldflags" -o "$1" .
}
case "$platform" in
  darwin)
    export CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=14.0
    export CGO_LDFLAGS="${CGO_LDFLAGS:-} -framework UniformTypeIdentifiers"
    app="$stage/Harness.app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
    cp packaging/Info.plist "$app/Contents/"
    plutil -replace CFBundleShortVersionString -string "${version%%-*}" "$app/Contents/Info.plist"
    plutil -replace CFBundleGetInfoString -string "Harness $version" "$app/Contents/Info.plist"
    swift packaging/icon.swift web/mark.svg "$work/Harness.iconset"
    iconutil --convert icns --output "$app/Contents/Resources/Harness.icns" "$work/Harness.iconset"
    compile "$app/Contents/MacOS/Harness"
    # Apple silicon requires a code signature. No distribution identity is used.
    codesign --force --sign - --entitlements packaging/entitlements.plist "$app"
    codesign --verify --strict "$app"
    filename="$prefix-macOS-$arch.zip"
    ditto -c -k --norsrc "$stage" "$work/$filename"
    ;;
  windows)
    cp packaging/Verify.ps1 "$stage/"
    # Use the system WebView2 Runtime on Windows 11.
    export CGO_ENABLED=0
    ldflags+=" -H=windowsgui"
    compile "$stage/Harness.exe"
    filename="$prefix-Windows-$arch.zip"
    if [[ "$(go env GOHOSTOS)" == windows ]]; then
      HARNESS_STAGE="$(cygpath -w "$stage")"
      HARNESS_ZIP="$(cygpath -w "$work/$filename")"
      export HARNESS_STAGE HARNESS_ZIP
      powershell.exe -NoProfile -NonInteractive -Command '$ErrorActionPreference="Stop"; Compress-Archive -Path (Join-Path $env:HARNESS_STAGE "*") -DestinationPath $env:HARNESS_ZIP'
    else
      (cd "$stage" && zip -q -r "../$filename" .)
    fi
    ;;
  linux)
    export CGO_ENABLED=1
    pkg-config --exists gtk+-3.0 webkit2gtk-4.1 || {
      echo "Install libgtk-3-dev and libwebkit2gtk-4.1-dev first." >&2
      exit 1
    }
    tags+=",webkit2_41"
    compile "$stage/Harness"
    cp web/mark.svg "$stage/Harness.svg"
    filename="$prefix-Linux-$arch.tar.gz"
    tar -czf "$work/$filename" -C "$stage" .
    ;;
  *)
    echo "Unsupported desktop platform $platform" >&2
    exit 1
    ;;
esac
mv "$work/$filename" "$destination/$filename"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  printf 'archive=%s\n' "$filename" >> "$GITHUB_OUTPUT"
fi
printf 'Created %s\n' "$destination/$filename"
