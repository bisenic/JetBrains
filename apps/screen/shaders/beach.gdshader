shader_type spatial;
render_mode cull_back, specular_disabled;

// The beach in front of the arena, all colour and no texture: the meadow ends in a wavy line, then dry sand,
// wet sand, and a sea whose edge washes up and down the sand. Foam at the waterline, rows of small waves
// running in, soft light patches with thin outlines drifting with the wind (toon_water.gdshaderinc), lighter
// shallow water over darker deep water. Smooth and stylized: every line curves and has a soft edge.
// `edge_z` is the arena's front edge; everything is measured outward (toward the camera) from it.
#include "res://shaders/wind.gdshaderinc"
#include "res://shaders/toon_water.gdshaderinc"

uniform float edge_z = 12.5;
// Where the grass ends, the mean waterline and how far the water washes up and down (m outward of edge_z).
uniform float grass_at = -1.1;
uniform float shore_at = 0.95;
uniform float wash = 0.4;
uniform vec4 sand_color : source_color = vec4(0.93, 0.84, 0.6, 1.0);
uniform vec4 wet_sand_color : source_color = vec4(0.78, 0.66, 0.44, 1.0);
uniform vec4 shallow_color : source_color = vec4(0.45, 0.88, 0.92, 1.0);
uniform vec4 deep_color : source_color = vec4(0.1, 0.45, 0.82, 1.0);
uniform vec4 foam_color : source_color = vec4(0.97, 1.0, 1.0, 1.0);
// Metres one light patch on the sea is about across.
uniform float pattern_size_m = 1.6;

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

vec2 hash2(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return fract(sin(p) * 43758.5453);
}

void fragment() {
	float t = TIME * wind_speed;
	float x = world_pos.x;
	float d = world_pos.z - edge_z;

	// The meadow reaches into the sand in soft tongues; under the grass this sheet draws nothing.
	float grass_line = grass_at + 0.3 * sin(x * 0.55) + 0.18 * sin(x * 1.7 + 1.3) + 0.08 * sin(x * 4.1);
	if (d < grass_line) {
		discard;
	}

	// The waterline breathes: the whole sea comes in and goes out, a little later further along the beach.
	float breath = sin(t * 0.9 + x * 0.12);
	float shore = shore_at - wash * breath + 0.1 * sin(x * 0.9 + t * 0.6) + 0.05 * sin(x * 2.7 - t);
	float depth = d - shore;

	// Sand: darker and wet wherever the water reaches, drying toward the grass, with a fine speckle.
	float reach = shore_at - wash;
	float wet = smoothstep(reach - 0.45, reach + 0.05, d);
	vec3 sand = mix(sand_color.rgb, wet_sand_color.rgb, wet * 0.85);
	sand *= 0.97 + 0.06 * hash2(floor(world_pos.xz * 7.0)).x;
	// A darker rim where the sand meets the grass.
	sand *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.18, d - grass_line));

	// Water: shallow to deep, light patches, rows of waves coming in, foam where it meets the sand.
	vec2 p = world_pos.xz;
	vec3 sea = mix(shallow_color.rgb, deep_color.rgb, smoothstep(0.0, 5.5, depth));
	sea = toon_water_surface(sea, foam_color.rgb, p / (pattern_size_m * vec2(1.8, 0.8)), t, 0.8 * smoothstep(0.3, 1.4, depth));
	// Wave rows: one every 2.6 m, moving toward the sand, bending gently along their length, broken into
	// pieces that fade in and out at their ends, fading out to sea.
	float phase = depth / 2.6 + t * 0.16 + 0.12 * sin(x * 0.35) + 0.15 * toon_noise(p * 0.4);
	float row = fract(phase);
	float piece = toon_noise(vec2(x * 0.35, floor(phase) * 3.1)) + 0.25;
	// The edge softness comes from `phase`, not `row`: fract() jumps once a row, and its fwidth would light a
	// one-pixel line there.
	float crest = (1.0 - smoothstep(0.035, 0.035 + fwidth(phase) * 1.5, abs(row - 0.5))) * smoothstep(0.0, 0.25, piece);
	sea = mix(sea, foam_color.rgb, crest * 0.75 * (1.0 - smoothstep(1.0, 8.0, depth)) * smoothstep(0.1, 0.5, depth));
	// Foam at the waterline: wider while the sea comes in, thin as it leaves, its edge wobbling softly.
	float foam_w = 0.12 + 0.09 * max(breath, 0.0) + 0.05 * toon_noise(p * 2.5 + wind_dir * t * 0.4);
	float foam = 1.0 - toon_band(depth, foam_w, 0.01);
	// A thin second foam line just beyond, broken into pieces.
	float lace = toon_line(depth, foam_w + 0.12 + 0.04 * sin(x * 1.3 + t), 0.018)
		* smoothstep(-0.05, 0.15, toon_noise(vec2(x * 0.9 - t * 0.2, t * 0.1)));
	sea = mix(sea, foam_color.rgb, max(foam, lace * 0.8));

	// A thin film of water left on the sand just above the line, so the edge is never a hard cut.
	float film = smoothstep(-0.14, 0.0, depth) * 0.35;
	vec3 col = depth > 0.0 ? sea : mix(sand, shallow_color.rgb, film);

	ALBEDO = col;
	ROUGHNESS = 1.0;
}
