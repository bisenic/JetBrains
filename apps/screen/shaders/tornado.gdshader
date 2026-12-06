shader_type spatial;
render_mode unshaded, cull_disabled, blend_mix, depth_draw_never, shadows_disabled;

// A stylized tornado shell: drawn on a funnel (UV.x once around, UV.y 0 = feet, 1 = top). Toon wind streaks in
// three flat tones (shade, body, glowing white core) lean round the funnel and climb it. A low `cut` gives a
// nearly solid body, a high one a few loose ribbons. The silhouette is shaded darker, so the funnel reads as a
// round volume. The whole funnel corkscrews (`sway`) and ripples in the vertex stage.
// `age` (seconds) drives all motion, so the view decides the clock.

uniform vec3 dark_color : source_color = vec3(0.35, 0.45, 0.75);
uniform vec3 main_color : source_color = vec3(0.78, 0.82, 1.0);
uniform vec3 core_color : source_color = vec3(1.0);
uniform float core_energy = 1.6;  // > 1 = picked up by the environment glow
uniform float age = 0.0;
uniform float spin = 1.2;    // turns of the pattern per second
uniform float twist = 1.4;   // how far the streaks lean: turns over the whole height
uniform float rise = 0.6;    // how fast the streaks climb
uniform float cut = 0.46;    // higher = fewer, thinner streaks
uniform float opacity = 1.0;
uniform float rim = 0.6;     // how much darker the silhouette is
uniform float grow : hint_range(0.0, 1.0) = 1.0;
uniform float gust : hint_range(0.0, 1.0) = 0.0;  // 1 right on a damage tick
uniform float sway = 0.35;   // metres the top corkscrews off the axis (the same for every shell)
uniform float phase = 0.0;

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Value noise that repeats every `period` cells in x, so it closes round the funnel without a seam.
float pnoise(vec2 p, float period) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float x0 = mod(i.x, period);
	float x1 = mod(i.x + 1.0, period);
	return mix(mix(hash(vec2(x0, i.y)), hash(vec2(x1, i.y)), f.x), mix(hash(vec2(x0, i.y + 1.0)), hash(vec2(x1, i.y + 1.0)), f.x), f.y);
}

void vertex() {
	float t = UV.y;
	float pulse = 1.0 + 0.07 * sin(t * 9.0 - age * 9.0 + phase) + 0.14 * gust * t;
	VERTEX.xz *= pulse * grow;
	VERTEX.y *= mix(0.4, 1.0, grow);
	// The axis corkscrews: keep in step with `_axis` in tornado_view.gd.
	VERTEX.xz += vec2(sin(age * 3.2 + t * 4.0), cos(age * 3.2 + t * 4.0)) * sway * pow(t, 1.5) * grow;
}

void fragment() {
	float v = UV.y;
	float x = UV.x + v * twist - age * spin;
	float n = pnoise(vec2(x * 3.0 + phase, v * 4.5 - age * rise * 4.5), 3.0) * 0.62
		+ pnoise(vec2(x * 6.0 - phase, v * 10.0 - age * rise * 10.0), 6.0) * 0.38;
	// Denser at the feet, torn open towards the top, closed off at both rims.
	float value = n + (1.0 - v) * 0.12 + gust * 0.05 - smoothstep(0.65, 1.0, v) * 0.5 - smoothstep(0.05, 0.0, v) * 0.4;

	float edge = pow(1.0 - abs(dot(normalize(NORMAL), normalize(VIEW))), 2.0);
	float body = smoothstep(cut + 0.1, cut + 0.12, value - edge * rim * 0.25);
	float core = smoothstep(cut + 0.25, cut + 0.27, value - edge * rim * 0.25);
	ALBEDO = mix(mix(dark_color, main_color, body), core_color * core_energy, core);
	ALPHA = smoothstep(cut, cut + 0.025, value) * opacity * grow;
}
