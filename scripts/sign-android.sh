#!/usr/bin/env bash
# Sign only on the dedicated release runner. Never run Gradle with these secrets.
set -euo pipefail
umask 077
fail() { echo "::error::$1" >&2; exit 1; }
[[ $# == 2 && -s "$1" && ! -e "$2" ]] || fail "Expected an unsigned APK and an unused output path."
[[ -n ${SAAZ_KEYSTORE_B64:-} && -n ${SAAZ_KEYSTORE_PASS:-} ]] || fail "Signing secrets missing. Restore the existing key before releasing."
[[ ${GITHUB_RUN_NUMBER:-} =~ ^[1-9][0-9]*$ && $GITHUB_RUN_NUMBER -gt 51 ]] || fail "Build number must exceed 51."

# Public signer certificate from the signed APK in run 49153367025.
expected=218b953466ef7d8222b7787a64e7affc77160f1adbbe5a857793f3895ae2e110
sdk="${ANDROID_HOME:?Android SDK required}/build-tools"
tools=$(find "$sdk" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' | sort -V | tail -1)
[[ -x "$tools/apksigner" && -x "$tools/aapt" ]] || fail "Android build tools missing."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
printf '%s' "$SAAZ_KEYSTORE_B64" | base64 --decode > "$tmp/release.keystore"
unset SAAZ_KEYSTORE_B64

actual=$(keytool -exportcert -keystore "$tmp/release.keystore" -alias saaz \
  -storepass:env SAAZ_KEYSTORE_PASS | sha256sum | cut -d' ' -f1)
[[ "$actual" == "$expected" ]] || fail "Signing certificate differs from Build 51."
"$tools/apksigner" sign --ks "$tmp/release.keystore" --ks-key-alias saaz \
  --ks-pass env:SAAZ_KEYSTORE_PASS --key-pass env:SAAZ_KEYSTORE_PASS \
  --out "$tmp/signed.apk" "$1"
unset SAAZ_KEYSTORE_PASS
# Only release an APK with the expected package, version and exactly one matching signer.
report=$("$tools/apksigner" verify --verbose --print-certs "$tmp/signed.apk")
signers=$(sed -nE 's/^Signer #[0-9]+ certificate SHA-256 digest: ([[:xdigit:]]+)$/\1/p' <<< "$report")
[[ "${signers,,}" == "$expected" ]] || fail "Signed APK identity check failed."
info=$("$tools/aapt" dump badging "$tmp/signed.apk")
[[ "$info" == "package: name='io.github.shahbazmir.saaz' versionCode='$GITHUB_RUN_NUMBER' "* ]] || fail "Unexpected package or version."
mv "$tmp/signed.apk" "$2"
echo "Verified SAAZ update signing identity, package and version $GITHUB_RUN_NUMBER."
