"""Builds assets/sounds/*.ogg (the big screen's sound effects) from the raw downloads.

    pip install numpy imageio-ffmpeg        (dev only: ffmpeg decodes/encodes, numpy cuts and mixes)
    python scripts/make-sounds.py --epidemic <dir with the Epidemic Sound .mp3> --cc0 <dir with the CC0 packs>

Every clip is cut, faded, loudness-matched (RMS, then a peak ceiling of -1 dBFS), loops get a crossfaded seam,
and the result is mono Ogg Vorbis. The snake hiss is synthesized here (filtered noise). Sources and licences:
assets/sounds/CREDITS.md. Which game event plays which clip: assets/sounds/sounds.json (read by the Godot screen).
"""
import argparse
import glob
import os
import subprocess
import sys

import imageio_ffmpeg
import numpy as np

SR = 44100
FF = imageio_ffmpeg.get_ffmpeg_exe()
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'sounds')

# name: (source, file pattern, start s, length s, target RMS dBFS, loop)
# source: E = Epidemic Sound downloads, C = CC0 packs. Lengths of 0 = to the end of the file.
CLIPS = {
    # --- Epidemic Sound (the team's licence) ---
    'shotgun_1': ('E', '*Shotgun, Shot, Fat*', 0.00, 1.40, -17, False),
    'shotgun_2': ('E', '*Shotgun, Shot, Fat*', 2.35, 1.40, -17, False),
    'reload_shell_1': ('E', '*Reload, Cartridge*', 0.78, 0.45, -22, False),
    'reload_shell_2': ('E', '*Reload, Cartridge*', 1.58, 0.45, -22, False),
    'reload_pump': ('E', '*Reload, Cartridge*', 5.05, 0.65, -20, False),
    'laser_beam_1': ('E', '*Laser, Beam*', 0.00, 1.15, -18, False),
    'laser_beam_2': ('E', '*Laser, Beam*', 2.30, 1.15, -18, False),
    'laser_beam_3': ('E', '*Laser, Beam*', 4.70, 1.15, -18, False),
    'hit_flesh_1': ('E', '*Impact, Hit, Body*', 0.10, 0.45, -18, False),
    'hit_flesh_2': ('E', '*Impact, Hit, Body*', 1.80, 0.45, -18, False),
    'hit_flesh_3': ('E', '*Impact, Hit, Body*', 3.40, 0.45, -18, False),
    'hit_flesh_4': ('E', '*Impact, Hit, Body*', 5.00, 0.45, -18, False),
    'explosion': ('E', '*Bomb, Explosion*', 0.00, 1.60, -16, False),
    'bug_scuttle_loop': ('E', '*Insect, Long Legged*', 0.10, 3.10, -22, True),
    'bug_squeak': ('E', '*Happy Squeak*', 0.00, 0, -19, False),
    'critter_voice': ('E', '*Weird Dog*', 0.00, 0, -19, False),
    # --- CC0 (Kenney, artisticdude, qubodup, IgnasD, Little Robot Sound Factory) ---
    'swish_light_1': ('C', 'swishes/**/swish-1.wav', 0, 0, -18, False),
    'swish_light_2': ('C', 'swishes/**/swish-3.wav', 0, 0, -18, False),
    'swish_heavy_1': ('C', 'swishes/**/swish-7.wav', 0, 0, -17, False),
    'swish_heavy_2': ('C', 'swishes/**/swish-9.wav', 0, 0, -17, False),
    'slash_1': ('C', 'RPGsounds_Kenney/**/knifeSlice.ogg', 0, 0, -18, False),
    'slash_2': ('C', 'RPGsounds_Kenney/**/knifeSlice2.ogg', 0, 0, -18, False),
    'wall_logs': ('C', 'RPGsounds_Kenney/**/chop.ogg', 0, 0, -17, False),
    'ice_1': ('C', 'kenney_interfaceSounds/**/glass_001.ogg', 0, 0, -20, False),
    'ice_2': ('C', 'kenney_interfaceSounds/**/glass_003.ogg', 0, 0, -20, False),
    'shield_up': ('C', 'sci-fi_sounds/**/forceField_000.ogg', 0, 0, -21, False),
    'reflect': ('C', 'sci-fi_sounds/**/impactMetal_002.ogg', 0, 0, -19, False),
    'heal': ('C', 'Digital_SFX_Set/powerUp2.mp3', 0, 0, -20, False),
    'pickup': ('C', 'Digital_SFX_Set/powerUp7.mp3', 0, 0, -19, False),
    'pickup_spawn': ('C', 'kenney_interfaceSounds/**/drop_002.ogg', 0, 0, -22, False),
    'perfect': ('C', 'kenney_interfaceSounds/**/confirmation_002.ogg', 0, 0, -20, False),
    'fizzle': ('C', 'kenney_interfaceSounds/**/error_004.ogg', 0, 0, -19, False),
    'ko': ('C', 'kenney_interfaceSounds/**/bong_001.ogg', 0, 0, -17, False),
    'stun': ('C', 'Digital_SFX_Set/zapThreeToneDown.mp3', 0, 0, -21, False),
    'respawn': ('C', 'Digital_SFX_Set/phaseJump1.mp3', 0, 0, -21, False),
    'rocket': ('C', 'sci-fi_sounds/**/thrusterFire_000.ogg', 0.00, 0.90, -20, False),
    'tornado': ('C', 'wind/**/Wind.ogg', 1.00, 1.30, -17, False),
    'round_start': ('C', 'Digital_SFX_Set/zapThreeToneUp.mp3', 0, 0, -18, False),
    'round_end': ('C', 'Digital_SFX_Set/threeTone2.mp3', 0, 0, -18, False),
}

FADE_IN_S = 0.004
FADE_OUT_S = 0.12
LOOP_XFADE_S = 0.25
PEAK_CEILING_DB = -1.0


def decode(path: str) -> np.ndarray:
    raw = subprocess.run([FF, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    if x.size == 0:
        raise RuntimeError(f'could not decode {path}')
    return x


def encode(x: np.ndarray, path: str) -> None:
    pcm = (np.clip(x, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
    subprocess.run([FF, '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '4', path], input=pcm, check=True)


def fade(x: np.ndarray, fade_in: float, fade_out: float) -> np.ndarray:
    x = x.copy()
    n_in, n_out = int(fade_in * SR), int(fade_out * SR)
    if n_in > 0:
        x[:n_in] *= np.linspace(0.0, 1.0, n_in)
    if n_out > 0:
        n_out = min(n_out, x.size // 2)
        x[-n_out:] *= np.linspace(1.0, 0.0, n_out) ** 2
    return x


def seamless(x: np.ndarray) -> np.ndarray:
    """The tail is crossfaded into the head, so playing it on repeat has no click and no gap."""
    n = int(LOOP_XFADE_S * SR)
    head, body, tail = x[:n], x[n:-n], x[-n:]
    t = np.linspace(0.0, 1.0, n)
    mixed = tail * np.cos(t * np.pi / 2) + head * np.sin(t * np.pi / 2)
    return np.concatenate([body, mixed])


def level(x: np.ndarray, rms_db: float) -> np.ndarray:
    active = x[np.abs(x) > 10 ** (-50 / 20)]
    rms = np.sqrt(np.mean(active ** 2)) if active.size else 1e-6
    x = x * (10 ** (rms_db / 20) / rms)
    peak = np.max(np.abs(x))
    ceiling = 10 ** (PEAK_CEILING_DB / 20)
    return x * (ceiling / peak) if peak > ceiling else x


def hiss(length: float, rate_hz: float) -> np.ndarray:
    """A snake's hiss: noise band-passed to 2.5-9 kHz, a soft attack, a slow tremolo and a long tail."""
    rng = np.random.default_rng(7)
    n = int(length * SR)
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    spec *= np.exp(-((np.log(f + 1) - np.log(5000)) ** 2) / (2 * 0.35 ** 2))
    x = np.fft.irfft(spec, n)
    t = np.arange(n) / SR
    env = np.minimum(t / 0.06, 1.0) * np.clip((length - t) / (length * 0.55), 0.0, 1.0) ** 1.5
    return x * env * (0.8 + 0.2 * np.sin(2 * np.pi * rate_hz * t))


# Footsteps on grass: single CC0 steps (Fantozzi, grass/sand) laid out at walking / running pace into seamless
# loops. name: (step length s, steps per loop, seconds between steps, pitch range, cut each step at s, RMS dBFS)
STEP_FILES = 'Fantozzi-footsteps/flac/Fantozzi-Sand*.flac'
STEP_LOOPS = {
    'steps_walk_loop': (0.50, 8, (0.90, 1.00), 0.34, -25),
    'steps_run_loop': (0.31, 12, (0.98, 1.08), 0.22, -23),
}


def soften(x: np.ndarray, low_hz: float = 120.0, high_hz: float = 5500.0) -> np.ndarray:
    """Band-limit a step: no rumble, and the hard top of the gravel crunch rolled off, so it reads as soft grass."""
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(x.size, 1 / SR)
    spec *= 1 / np.sqrt(1 + (low_hz / np.maximum(f, 1)) ** 4) / np.sqrt(1 + (f / high_hz) ** 4)
    return np.fft.irfft(spec, x.size)


def step_loop(steps: list, interval: float, count: int, pitch: tuple, cut: float, seed: int) -> np.ndarray:
    """`count` steps, `interval` apart, each a random sample with its own pitch, level and a little timing jitter.
    Tails that run past the end wrap round to the start, so the loop repeats with no seam."""
    rng = np.random.default_rng(seed)
    n = int(interval * count * SR)
    out = np.zeros(n, np.float32)
    last = -1
    for i in range(count):
        k = int(rng.integers(len(steps)))
        if k == last:
            k = (k + 1) % len(steps)
        last = k
        rate = rng.uniform(*pitch)
        src = steps[k]
        y = np.interp(np.arange(0, src.size - 1, rate), np.arange(src.size), src)[: int(cut * SR)]
        y = fade(y, 0.002, 0.04) * 10 ** (rng.uniform(-3.5, 0.0) / 20)
        at = int((i * interval + rng.uniform(-0.012, 0.012)) * SR) % n
        idx = (at + np.arange(y.size)) % n
        np.add.at(out, idx, y)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--epidemic', required=True)
    ap.add_argument('--cc0', required=True)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    roots = {'E': args.epidemic, 'C': args.cc0}
    for name, (src, pattern, start, length, rms_db, loop) in CLIPS.items():
        found = sorted(p for p in glob.glob(os.path.join(roots[src], '**', pattern), recursive=True)
                       if not os.path.basename(p).startswith('._'))
        found = found or sorted(glob.glob(os.path.join(roots[src], pattern), recursive=True))
        if not found:
            sys.exit(f'{name}: nothing matches {pattern} in {roots[src]}')
        x = decode(found[0])
        a = int(start * SR)
        b = a + int(length * SR) if length > 0 else x.size
        x = x[a:b]
        x = seamless(x) if loop else fade(x, FADE_IN_S if start > 0 else 0.0, FADE_OUT_S if length > 0 else 0.01)
        encode(level(x, rms_db), os.path.join(OUT, f'{name}.ogg'))
        print(f'{name:18s} {x.size / SR:5.2f}s  <- {os.path.basename(found[0])}')
    steps = []
    for path in sorted(glob.glob(os.path.join(args.cc0, STEP_FILES))):
        x = decode(path)
        on = np.where(np.abs(x) > 0.02)[0]
        steps.append(soften(x[max(0, on[0] - 40):]) if on.size else x)
    if not steps:
        sys.exit(f'footsteps: nothing matches {STEP_FILES} in {args.cc0}')
    for seed, (name, (interval, count, pitch, cut, rms_db)) in enumerate(STEP_LOOPS.items()):
        x = step_loop(steps, interval, count, pitch, cut, seed + 3)
        encode(level(x, rms_db), os.path.join(OUT, f'{name}.ogg'))
        print(f'{name:18s} {x.size / SR:5.2f}s  <- {len(steps)} grass steps, one every {interval:.2f}s')
    for name, length, rate in (('snake_hiss', 0.55, 9.0), ('trap_hiss', 1.1, 6.0)):
        encode(level(hiss(length, rate), -24), os.path.join(OUT, f'{name}.ogg'))
        print(f'{name:18s} {length:5.2f}s  <- synthesized')


if __name__ == '__main__':
    main()
