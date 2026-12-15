#!/usr/bin/env bash
# Run only after Gradle exits. Supply paths, never the password itself, as arguments.
set -euo pipefail
umask 077
if [[ $# != 5 ]]; then
  echo "Usage: bash scripts/sign-personal.sh unsigned.apk personal.p12 password-file version-code output.apk" >&2
  exit 1
fi
input=$1
store=$2
password=$3
version=$4
output=$5
[[ -s "$input" && -s "$store" && -s "$password" && ! -e "$output" && "$version" =~ ^[1-9][0-9]*$ ]]
expected=a8e965b09bdfbbfaeeb444671e8d834cc98ee2ac37566a4c72107e98f0200efd
pkg=io.github.shahbazmir.saaz.personal
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
checkPackage() {
  local info
  info=$(aapt dump badging "$1")
  [[ "$info" == "package: name='$pkg' versionCode='$version' "* ]] || { echo 'Wrong Personal package or version.' >&2; exit 1; }
}
checkPackage "$input"
actual=$(keytool -exportcert -alias saaz-personal -keystore "$store" -storepass:file "$password" | openssl dgst -sha256 | awk '{print $NF}')
[[ "$actual" == "$expected" ]] || { echo 'Wrong Personal signing key.' >&2; exit 1; }
apksigner sign --ks "$store" --ks-key-alias saaz-personal --ks-pass "file:$password" \
  --out "$tmp/signed.apk" "$input"
report=$(apksigner verify --verbose --print-certs "$tmp/signed.apk")
signers=$(sed -nE 's/^Signer #[0-9]+ certificate SHA-256 digest: ([[:xdigit:]]+)$/\1/p' <<< "$report")
[[ "$signers" == "$expected" ]] || { echo 'Unexpected Personal signer.' >&2; exit 1; }
checkPackage "$tmp/signed.apk"
mv "$tmp/signed.apk" "$output"
echo "Verified Saaz Personal $version with the original Personal signer."
