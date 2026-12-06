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

## CC0 (public domain), from OpenGameArt.org

| Clips | Source |
|---|---|
| `slash_1`, `slash_2` (knifeSlice), `wall_logs` (chop) | Kenney, [50 RPG sound effects](https://opengameart.org/content/50-rpg-sound-effects) |
| `ice_1`, `ice_2` (glass), `pickup_spawn` (drop), `perfect` (confirmation), `fizzle` (error), `ko` (bong) | Kenney, [Interface Sounds](https://opengameart.org/content/interface-sounds) |
| `shield_up` (forceField), `reflect` (impactMetal), `rocket` (thrusterFire) | Kenney, [Sci-fi Sounds](https://opengameart.org/content/sci-fi-sounds) |
| `heal`, `pickup` (powerUp), `stun`, `respawn`, `round_start`, `round_end` | Little Robot Sound Factory / Kenney, [63 Digital sound effects](https://opengameart.org/content/63-digital-sound-effects-lasers-phasers-space-etc) |
| `swish_light_1/2`, `swish_heavy_1/2` | artisticdude, [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) |
| `tornado` | IgnasD, [Wind](https://opengameart.org/content/wind) |
| `steps_walk_loop`, `steps_run_loop` (6 single grass/sand steps, laid out at walking and running pace by `make-sounds.py`) | Fantozzi, [Footsteps (Grass/Sand & Stone)](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone) |

## Made for this project (CC0)

| Clips | How |
|---|---|
| `snake_hiss`, `trap_hiss` | Synthesized in `scripts/make-sounds.py` (band-passed noise with an envelope) |
| `boomerang_turn` | `scripts/make-shot-sounds.py`: a reversed, pitched-up `swish_heavy_1` rising into a low `swish_light_2` flick |
| `boomerang_whirr_loop` | `scripts/make-shot-sounds.py`: the swishes above, 7 per second, with a synthesized air cut on every turn and an airy rush under it |
| `snake_hiss_long`, `snake_hiss_loop` | `scripts/make-shot-sounds.py`: `snake_hiss` stretched (same pitch), longer tail; the loop is crossfaded and wobbles |
| `bug_hit` | `scripts/make-shot-sounds.py`: a high-passed, pitched-up `hit_flesh_2` crack, a click and the start of `bug_squeak` |
| `tornado_swell`, `tornado_swell_long` | `scripts/make-shot-sounds.py`: synthesized from noise (a roar in three bands swirling at the spin rate, a deep rumble, gusts and flung debris) with a slow swell in and out |

## Picked by the team

| Clips | Source |
|---|---|
| `laser_heat_ray`, `laser_heat_ray_loop` | Cut by `scripts/make-shot-sounds.py` from a "heat ray eyes" sound effect the team supplied (not in the repo). Its licence is unknown: check it, or replace the clip, before publishing the game. |

## Music (`assets/music`)

| Tracks | Source |
|---|---|
| `track_1`, `track_2`, `track_3` | The three songs of the team's own game *Humanity's Final Hour* (`muzika_1`-`muzika_3` there), made by a friend of the author. Ask him before publishing the game outside the team. |
