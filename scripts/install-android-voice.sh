#!/usr/bin/env bash
# Run from the repository root on Linux. Kokoro Hindi and Piper use espeak-ng
# data. Sherpa 2.0.4 skips Devanagari with the current Kokoro voice pack.
set -euo pipefail
version=v1.13.8
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

curl -fsSL --retry 3 -o "$tmp/android.tar.bz2" \
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/$version/sherpa-onnx-$version-android.tar.bz2"
curl -fsSL --retry 3 -o "$tmp/Tts.kt" \
  "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/$version/sherpa-onnx/kotlin-api/Tts.kt"

# Check the native library archive and its matching Kotlin API before installing either.
(
  cd "$tmp"
  sha256sum --check <<'SUMS'
2ff63469a71cb6009aa2e3ed5f4a670f8abdcbe4bb9ffd23776afc792a6b4f44  android.tar.bz2
1a2a19e247553f774c5abdfda8319ce9e1a44e21279b16dc2c63e963a82ea9b1  Tts.kt
SUMS
  tar -xjf android.tar.bz2 ./jniLibs/{arm64-v8a,x86_64}/{libsherpa-onnx-jni,libonnxruntime}.so
)

main=android/app/src/main
install -d "$main/java/com/k2fsa/sherpa/onnx"
for abi in arm64-v8a x86_64; do
  install -d "$main/jniLibs/$abi"
  install -m 0644 "$tmp"/jniLibs/"$abi"/*.so "$main/jniLibs/$abi/"
done
install -m 0644 "$tmp/Tts.kt" "$main/java/com/k2fsa/sherpa/onnx/"
