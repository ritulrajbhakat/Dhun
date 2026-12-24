"""Generates a deterministic 16 s, 120 BPM, 4-on-the-floor stereo test track and encodes it to MP3 with LAME."""
import math
import struct
import subprocess
import sys
import wave

SR, SECONDS = 44100, 16


def main(out_mp3: str, BPM: float = 120.0, bass_hz: float = 55.0) -> None:
    n = SR * SECONDS
    beat = SR * 60.0 / BPM
    frames = bytearray()
    for i in range(n):
        t_in_beat = (i % beat) / SR
        kick = math.sin(2 * math.pi * (60 + 90 * math.exp(-t_in_beat * 40)) * t_in_beat) * math.exp(-t_in_beat * 12)
        off = ((i + beat / 2) % beat) / SR
        hat = (((i * 1103515245 + 12345) >> 8) & 0xFF) / 255.0 - 0.5
        hat *= math.exp(-off * 60) * 0.25
        bar = int(i // (beat * 4))
        bass = 0.12 * math.sin(2 * math.pi * (bass_hz if bar % 2 == 0 else bass_hz * 1.122) * i / SR)
        s = max(-1.0, min(1.0, 0.8 * kick + hat + bass))
        v = int(s * 30000)
        frames += struct.pack("<hh", v, v)
    wav_path = out_mp3 + ".wav"
    with wave.open(wav_path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(bytes(frames))
    subprocess.run(["lame", "--quiet", "-b", "128", wav_path, out_mp3], check=True)


if __name__ == "__main__":
    main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 120.0, float(sys.argv[3]) if len(sys.argv) > 3 else 55.0)
