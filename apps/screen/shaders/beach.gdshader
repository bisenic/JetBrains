shader_type spatial;
render_mode cull_back, specular_disabled;

// The beach in front of the arena, all colour and no texture: the meadow ends in a wavy line, then dry sand,
// wet sand, and a sea whose edge washes up and down the sand. Foam at the waterline, rows of small waves
// running in, thin light ripple lines drifting with the wind, lighter shallow water over darker deep water.
// `edge_z` is the arena's front edge; everything is measured outward (toward the camera) from it.
#include "res://shaders/wind.gdshaderinc"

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

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

vec2 hash2(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return fract(sin(p) * 43758.5453);
}

// How close a spot is to the border between two slowly circling cells (0 on the border), as in water.gdshader.
float cell_border(vec2 p, float t) {
	vec2 cell = floor(p);
	vec2 f = fract(p);
	float d1 = 8.0;
	float d2 = 8.0;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			vec2 o = vec2(float(x), float(y));
			vec2 h = hash2(cell + o);
			vec2 at = o + 0.5 + 0.38 * sin(t + 6.2831 * h);
			float d = length(at - f);
			if (d < d1) {
				d2 = d1;
				d1 = d;
			} else if (d < d2) {
				d2 = d;
			}
		}
	}
	return d2 - d1;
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

	// Water: shallow to deep, ripple lines, rows of waves coming in, foam where it meets the sand.
	vec3 sea = mix(shallow_color.rgb, deep_color.rgb, smoothstep(0.0, 5.5, depth));
	vec2 q = world_pos.xz + 0.06 * vec2(sin(world_pos.z * 3.0 + t * 0.9), cos(x * 3.0 + t * 0.8));
	vec2 drift = wind_dir * t * 0.1;
	float border = cell_border((q - drift) * 1.5, t * 0.5);
	float gaps = cell_border((q + drift.yx) * 0.6 + 7.3, t * 0.3);
	float ripples = (1.0 - smoothstep(0.03, 0.055, border)) * smoothstep(0.08, 0.2, gaps);
	sea = mix(sea, foam_color.rgb, ripples * 0.55 * smoothstep(0.3, 1.2, depth));
	// Wave rows: one every 2.6 m, moving toward the sand, broken up along their length and fading out to sea.
	float row = fract(depth / 2.6 + t * 0.16 + 0.12 * sin(x * 0.35));
	float crest = 1.0 - smoothstep(0.0, 0.07, abs(row - 0.5));
	float broken = smoothstep(0.35, 0.6, sin(x * 0.8 + floor(depth / 2.6 + t * 0.16) * 2.4) * 0.5 + 0.5);
	sea = mix(sea, foam_color.rgb, crest * broken * 0.7 * (1.0 - smoothstep(1.0, 8.0, depth)) * smoothstep(0.1, 0.5, depth));
	// Foam at the waterline: wider while the sea comes in, thin as it leaves.
	float foam_w = 0.1 + 0.08 * max(breath, 0.0) + 0.04 * sin(x * 3.0 + t * 1.7);
	sea = mix(sea, foam_color.rgb, 1.0 - smoothstep(foam_w, foam_w + 0.03, depth));

	// A thin film of water left on the sand just above the line, so the edge is never a hard cut.
	float film = smoothstep(-0.14, 0.0, depth) * 0.35;
	vec3 col = depth > 0.0 ? sea : mix(sand, shallow_color.rgb, film);

	ALBEDO = col;
	ROUGHNESS = 1.0;
}
