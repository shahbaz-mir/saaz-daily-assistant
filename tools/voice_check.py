"""Offline validation of /linked audio for both manual voice deployments."""
import io
import sys
import wave
from pathlib import Path


def valid_audio(data):
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            count = wav.getnframes()
            size = count * wav.getnchannels() * wav.getsampwidth()
            if size <= 8000 or size > len(data) or wav.getsampwidth() != 2:
                return False
            frames = wav.readframes(count)
            return len(frames) == size and any(frames)
    except (wave.Error, EOFError):
        return False


if __name__ == "__main__":
    if not valid_audio(Path(sys.argv[1]).read_bytes()):
        raise SystemExit("::error::/linked did not return a complete, non-silent 16-bit WAV.")
