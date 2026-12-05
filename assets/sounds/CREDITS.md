# Sound credits

The big screen's sound effects (`apps/screen/scripts/sound_layer.gd`). Which game event plays which clip, and how
loud: `sounds.json`. The clips are cut, levelled and converted to Ogg by `scripts/make-sounds.py`.

## Epidemic Sound (team licence, do not redistribute outside this project)

Downloaded by the team from Epidemic Sound under its subscription licence. They may be used in this game, but
the raw files must not be shared on their own. Keep this repository private, or remove them before publishing it.

| Clips | Source file |
|---|---|
| `shotgun_1`, `shotgun_2` | ES_Guns, Shotgun, Shot, Fat |
| `reload_shell_1`, `reload_shell_2`, `reload_pump` | ES_Guns, Shotgun, Pump Shotgun, Reload, Cartridge Insert Shell, Pump Action |
| `laser_beam_1..3` | ES_Lasers, Beam, Designed, Anime, Laser, Beam 03 |
| `hit_flesh_1..4` | ES_Bullets, Impact, Hit, Body, Flesh 02 |
| `explosion` | ES_Explosions, Misc, Bomb, Explosion, Small, Bang, Detonation 03 |
| `bug_scuttle_loop` | ES_Footsteps, Animal, Insect, Long Legged, Run, Scuttle Through Leaves, Dirt, Undergrowth |
| `bug_squeak` | ES_Creatures, Insectoid, Strange Insect, Happy Squeak |
| `critter_voice` | ES_Creatures, Small, Weird Dog, Voice 17 |
| `steps_run_loop` | ES_Footsteps, Human, Leaves, Running |
| `steps_walk_loop` | ES_Footsteps, Human, Tile, Walk |

## CC0 (public domain), from OpenGameArt.org

| Clips | Source |
|---|---|
| `slash_1`, `slash_2` (knifeSlice), `wall_logs` (chop) | Kenney, [50 RPG sound effects](https://opengameart.org/content/50-rpg-sound-effects) |
| `ice_1`, `ice_2` (glass), `pickup_spawn` (drop), `perfect` (confirmation), `fizzle` (error), `ko` (bong) | Kenney, [Interface Sounds](https://opengameart.org/content/interface-sounds) |
| `shield_up` (forceField), `reflect` (impactMetal), `rocket` (thrusterFire) | Kenney, [Sci-fi Sounds](https://opengameart.org/content/sci-fi-sounds) |
| `heal`, `pickup` (powerUp), `stun`, `respawn`, `round_start`, `round_end` | Little Robot Sound Factory / Kenney, [63 Digital sound effects](https://opengameart.org/content/63-digital-sound-effects-lasers-phasers-space-etc) |
| `swish_light_1/2`, `swish_heavy_1/2` | artisticdude, [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) |
| `tornado` | IgnasD, [Wind](https://opengameart.org/content/wind) |

## Made for this project (CC0)

| Clips | How |
|---|---|
| `snake_hiss`, `trap_hiss` | Synthesized in `scripts/make-sounds.py` (band-passed noise with an envelope) |
