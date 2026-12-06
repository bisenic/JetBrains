shader_type spatial;
render_mode unshaded, cull_disabled, blend_mix, depth_draw_never, shadows_disabled;

// A tornado seen from above: a flat disc (UV 0..1, the centre is the axis) of spiral cloud arms turning round an
// open eye, in two flat tones. A few of these stacked up the funnel are what the steep arena camera mostly sees.

uniform vec3 dark_color : source_color = vec3(0.35, 0.45, 0.75);
uniform vec3 main_color : source_color = vec3(0.78, 0.82, 1.0);
uniform float age = 0.0;
uniform float spin = 1.2;    // turns per second
uniform float arm_count = 3.0;
uniform float wind = 1.3;    // how far the arms trail behind towards the rim, in turns
uniform float eye = 0.3;     // the open middle, as a share of the disc
uniform float cut = 0.5;     // higher = thinner arms
uniform float opacity = 0.9;
uniform float phase = 0.0;
uniform float grow : hint_range(0.0, 1.0) = 1.0;
uniform float gust : hint_range(0.0, 1.0) = 0.0;

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float pnoise(vec2 p, float period) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float x0 = mod(i.x, period);
	float x1 = mod(i.x + 1.0, period);
	return mix(mix(hash(vec2(x0, i.y)), hash(vec2(x1, i.y)), f.x), mix(hash(vec2(x0, i.y + 1.0)), hash(vec2(x1, i.y + 1.0)), f.x), f.y);
}

void vertex() {
	VERTEX.xz *= grow * (1.0 + 0.06 * gust);
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float turn = atan(p.y, p.x) / TAU - age * spin + phase;
	float along = turn + r * wind;

	// Smooth arms, torn by noise that travels with them.
	float arms = sin(along * TAU * arm_count) * 0.5 + 0.5;
	float tear = pnoise(vec2(along * 8.0, r * 6.0 - age * 1.5 + phase * 7.0), 8.0);
	float value = arms * 0.65 + tear * 0.35 + gust * 0.05;
	value -= smoothstep(0.75, 1.0, r) * 0.6 + (1.0 - smoothstep(eye * 0.6, eye, r));

	float bright = smoothstep(cut + 0.26, cut + 0.29, value);
	ALBEDO = mix(dark_color, main_color, 0.35 + 0.65 * bright) * (1.0 + 0.25 * bright);
	ALPHA = smoothstep(cut, cut + 0.03, value) * opacity * grow;
}
