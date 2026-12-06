shader_type spatial;
render_mode cull_back, specular_disabled;

// Cartoon pond water. The pond is "everything within `radius` of the line a..b" (the same shape as in the
// data), so the shader knows how far every pixel is from the bank without a depth texture: light shallow
// water and a wobbling foam line at the bank, darker water in the middle, thin light ripple lines drifting
// with the wind, small waves running to the bank and a few sparkles.
#include "res://shaders/wind.gdshaderinc"

uniform vec2 seg_a = vec2(0.0);
uniform vec2 seg_b = vec2(0.0);
uniform float radius = 1.0;
uniform vec4 shallow_color : source_color = vec4(0.42, 0.86, 0.93, 1.0);
uniform vec4 deep_color : source_color = vec4(0.16, 0.56, 0.86, 1.0);
uniform vec4 foam_color : source_color = vec4(0.96, 1.0, 1.0, 1.0);
uniform float foam_width = 0.09;
uniform float ripple_scale = 2.4;
uniform float ripple_strength = 0.75;

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

vec2 hash2(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return fract(sin(p) * 43758.5453);
}

// How close a spot is to the border between two slowly circling cells (0 on the border): thin lines that
// keep changing shape, like light on shallow water.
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

float bank_distance(vec2 p) {
	vec2 ab = seg_b - seg_a;
	float along = clamp(dot(p - seg_a, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
	return radius - length(p - seg_a - ab * along);
}

void fragment() {
	float t = TIME * wind_speed;
	vec2 p = world_pos.xz;
	// A slow wobble so no line on the water is ever perfectly straight or still.
	vec2 q = p + 0.05 * vec2(sin(p.y * 3.0 + t * 0.9), cos(p.x * 3.0 + t * 0.8));
	float edge = bank_distance(q);

	vec3 col = mix(shallow_color.rgb, deep_color.rgb, smoothstep(0.0, radius * 0.7, edge));

	// Ripple lines: the borders of drifting cells, cut hard for the cartoon look. A second, larger pattern
	// breaks the net up so only some of the lines show at any moment.
	vec2 drift = wind_dir * t * 0.1;
	float border = cell_border((q - drift) * ripple_scale, t * 0.55);
	float gaps = cell_border((q + drift.yx) * ripple_scale * 0.45 + 7.3, t * 0.3);
	float ripples = (1.0 - smoothstep(0.035, 0.06, border)) * smoothstep(0.08, 0.2, gaps);
	col = mix(col, foam_color.rgb, ripples * ripple_strength * smoothstep(0.1, 0.3, edge));

	// A wave that starts in the water and runs out to the bank, again and again.
	float run = fract(t * 0.22);
	float wave_at = mix(0.55, foam_width, run) + 0.03 * sin(q.x * 4.0 + q.y * 3.0 + t);
	float wave = (1.0 - smoothstep(0.0, 0.035, abs(edge - wave_at))) * sin(run * 3.14159);
	col = mix(col, foam_color.rgb, wave * 0.6);

	// Foam along the bank, its width breathing a little.
	float width = foam_width * (1.0 + 0.35 * sin(q.x * 5.0 - q.y * 4.0 + t * 1.6));
	float foam = 1.0 - smoothstep(width, width + 0.02, edge);
	col = mix(col, foam_color.rgb, foam);

	// Sparkles: a few cells twinkle for a moment.
	vec2 sc = floor(p * 3.0);
	vec2 sh = hash2(sc);
	float twinkle = pow(max(sin(t * 1.7 + sh.x * 6.2831), 0.0), 24.0) * step(0.8, sh.y);
	float dot_d = length(fract(p * 3.0) - 0.5);
	col += foam_color.rgb * twinkle * (1.0 - smoothstep(0.08, 0.14, dot_d)) * smoothstep(0.15, 0.4, edge);

	ALBEDO = col;
	ROUGHNESS = 1.0;
}
