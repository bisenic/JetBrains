"""Cuts the trailer together: the parts filmed by the Godot screen (apps/screen/scripts/trailer.gd), back to back,
with one music track under all of them, as an H.264 .mp4 that loops (the last shot cuts straight to the first).

    blender -b --factory-startup --python scripts/blender/build_trailer.py -- \
        out=wip/trailer/jetpit-trailer.mp4 parts=wip/trailer/dm.avi:16,wip/trailer/swarm.avi:14 \
        [preroll=2] [fps=60] [music=assets/music/track_1.ogg] [music_from=0] [music_gain=0.36] [sfx_gain=0.62] [quality=MEDIUM] [percent=100]

`parts` = <movie>:<seconds of film> in order; each movie starts with `preroll` seconds that are cut away.
`music=none` leaves the game's own sounds only.
"""
import os
import sys

import bpy

args = dict(a.split("=", 1) for a in sys.argv[sys.argv.index("--") + 1:] if "=" in a)
fps = int(args.get("fps", "60"))
preroll = round(float(args.get("preroll", "2")) * fps)
music = args.get("music", "assets/music/track_1.ogg")
music_from = round(float(args.get("music_from", "0")) * fps)
music_gain = float(args.get("music_gain", "0.36"))
sfx_gain = float(args.get("sfx_gain", "0.62"))
out = os.path.abspath(args.get("out", "wip/trailer/jetpit-trailer.mp4"))

scene = bpy.context.scene
scene.render.fps = fps
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.render.resolution_percentage = int(args.get("percent", "100"))  # 75 = 1440x810, a small copy for sending (both sides must stay even)
# The film is already graded by the game: no second tone curve on top.
scene.view_settings.view_transform = "Standard"
scene.view_settings.look = "None"
editor = scene.sequence_editor_create()
strips = editor.strips if hasattr(editor, "strips") else editor.sequences
# Every frame is used once: no frame cache (by default it grows to 4 GB, more than a busy laptop has free).
bpy.context.preferences.system.memory_cache_limit = 256
for switch in ("use_cache_raw", "use_cache_final", "use_prefetch"):
    if hasattr(editor, switch):
        setattr(editor, switch, False)


def fade(strip, points):
    """Volume keyframes: [(frame, level), ...]."""
    for frame, level in points:
        strip.volume = level
        strip.keyframe_insert("volume", frame=frame)


at = 1
sounds = []
for i, part in enumerate(args["parts"].split(",")):
    path, seconds = part.rsplit(":", 1)
    path = os.path.abspath(path)
    length = round(float(seconds) * fps)
    movie = strips.new_movie(name=f"film{i}", filepath=path, channel=1, frame_start=at - preroll)
    movie.frame_offset_start = preroll
    movie.frame_final_duration = length
    sound = strips.new_sound(name=f"sfx{i}", filepath=path, channel=2, frame_start=at - preroll)
    sound.frame_offset_start = preroll
    sound.frame_final_duration = length
    sound.volume = sfx_gain
    sounds.append(sound)
    print(f"[trailer] {os.path.basename(path)}: frames {at}..{at + length - 1}")
    at += length
end = at - 1
scene.frame_start = 1
scene.frame_end = end

# The loop point: the sounds dip out at the very end and come back in at the start, so the cut does not click.
fade(sounds[0], [(1, 0.0), (1 + fps // 6, sfx_gain)])
fade(sounds[-1], [(end - fps // 2, sfx_gain), (end, 0.0)])
if music != "none":
    track = strips.new_sound(name="music", filepath=os.path.abspath(music), channel=3, frame_start=1 - music_from)
    track.frame_offset_start = music_from
    track.frame_final_duration = end
    fade(track, [(1, 0.0), (1 + fps // 5, music_gain), (end - round(fps * 1.2), music_gain), (end, 0.0)])

image = scene.render.image_settings
if hasattr(image, "media_type"):
    image.media_type = "VIDEO"
image.file_format = "FFMPEG"
ffmpeg = scene.render.ffmpeg
ffmpeg.format = "MPEG4"
ffmpeg.codec = "H264"
ffmpeg.constant_rate_factor = args.get("quality", "MEDIUM")
ffmpeg.ffmpeg_preset = "GOOD"
ffmpeg.gopsize = fps // 2
ffmpeg.audio_codec = "AAC"
ffmpeg.audio_bitrate = 192
ffmpeg.audio_mixrate = 48000
scene.render.filepath = out
scene.render.use_file_extension = False
bpy.ops.render.render(animation=True)
print(f"[trailer] wrote {out}: {end} frames, {end / fps:.2f} s")
