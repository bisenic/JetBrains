shader_type spatial;
render_mode cull_back, specular_disabled;

// Cartoon pond water, smooth and stylized (see toon_water.gdshaderinc for where the look comes from). The pond
// is "everything within `radius` of the line a..b" (the same shape as in the data), so the shader knows how far
// every pixel is from the bank without a depth texture: light shallow water and a soft wobbling foam band at the
// bank with a second thin foam line breathing in and out beside it, darker water in the middle, soft light
// patches drifting with the wind and a few sparkles.
#include "res://shaders/wind.gdshaderinc"
#include "res://shaders/toon_water.gdshaderinc"

uniform vec2 seg_a = vec2(0.0);
uniform vec2 seg_b = vec2(0.0);
uniform float radius = 1.0;
uniform vec4 shallow_color : source_color = vec4(0.42, 0.86, 0.93, 1.0);
uniform vec4 deep_color : source_color = vec4(0.16, 0.56, 0.86, 1.0);
uniform vec4 foam_color : source_color = vec4(0.96, 1.0, 1.0, 1.0);
uniform float foam_width = 0.1;
// Metres one light patch is about across.
uniform float pattern_size_m = 0.6;
uniform float pattern_strength = 0.85;

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

float bank_distance(vec2 p) {
	vec2 ab = seg_b - seg_a;
	float along = clamp(dot(p - seg_a, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
	return radius - length(p - seg_a - ab * along);
}

void fragment() {
	float t = TIME * wind_speed;
	vec2 p = world_pos.xz;
	float edge = bank_distance(p);

	// Shallow to deep, a smooth gradient.
	vec3 col = mix(shallow_color.rgb, deep_color.rgb, smoothstep(0.0, radius * 0.75, edge));
	// Light patches with a thin outline, fading out toward the bank where the foam takes over.
	col = toon_water_surface(col, foam_color.rgb, p / pattern_size_m, t, pattern_strength * smoothstep(0.08, 0.35, edge));

	// Foam along the bank: its inner edge wobbles with smooth noise and slowly breathes.
	float wobble = toon_noise(p * 3.5 + wind_dir * t * 0.3) * 0.06 + 0.015 * sin(t * 1.3);
	float foam = 1.0 - toon_band(edge, foam_width + wobble, 0.008);
	// A second thin foam line beside it that drifts away from the bank and fades, again and again.
	float run = fract(t * 0.25);
	float line_at = foam_width + 0.05 + run * 0.22 + wobble * 0.6;
	float ring = toon_line(edge, line_at, 0.014) * sin(run * 3.14159);
	// Broken into pieces along its length.
	ring *= smoothstep(-0.1, 0.15, toon_noise(p * 2.2 - t * 0.2));
	col = mix(col, foam_color.rgb, max(foam, ring * 0.85));

	// Sparkles: a few spots twinkle for a moment, soft round dots.
	vec2 sc = floor(p * 3.0);
	vec2 sh = toon_hash(sc) * 0.5 + 0.5;
	float twinkle = pow(max(sin(t * 1.7 + sh.x * 6.2831), 0.0), 16.0) * step(0.82, sh.y);
	float dot_d = length(fract(p * 3.0) - 0.5);
	col = mix(col, foam_color.rgb, twinkle * (1.0 - smoothstep(0.05, 0.12, dot_d)) * smoothstep(0.2, 0.45, edge));

	ALBEDO = col;
	ROUGHNESS = 1.0;
}
