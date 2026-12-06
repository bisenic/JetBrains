shader_type spatial;
render_mode unshaded, cull_disabled, blend_mix, depth_draw_never, depth_test_disabled, shadows_disabled;
// depth_test_disabled: the real hit radius must always show, drawn over the grass and anything else in the way.

// The ground under a stylized tornado, drawn on a flat square (UV 0..1, the centre is the tornado's axis and the
// square's half side is the real hit radius). A dark patch under the funnel, spiral wind arms turning in towards
// the middle, a shock ring that runs outwards after every damage tick (`pulse`), and a broken, crisp ring that
// marks the real reach.

uniform vec3 dark_color : source_color = vec3(0.35, 0.45, 0.75);
uniform vec3 main_color : source_color = vec3(0.78, 0.82, 1.0);
uniform float age = 0.0;
uniform float spin = 1.1;   // turns per second
uniform float grow : hint_range(0.0, 1.0) = 1.0;
uniform float gust : hint_range(0.0, 1.0) = 0.0;
uniform float arms : hint_range(0.0, 1.0) = 1.0;   // 0 = no shade and no spiral arms, only the shock and the ring
uniform float pulse : hint_range(0.0, 1.0) = 1.0;  // 0 right on a damage tick, 1 just before the next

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
	VERTEX.xz *= grow;
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float turn = atan(p.y, p.x) / TAU - age * spin;

	// Spiral arms: the further out, the further behind.
	float arm_noise = pnoise(vec2((turn + r * 0.9) * 4.0, r * 9.0 + age * 2.0), 4.0);
	float swirl = arms * smoothstep(0.55, 0.58, arm_noise + gust * 0.06) * smoothstep(0.1, 0.3, r) * (1.0 - smoothstep(0.7, 0.9, r));

	// The shade under the funnel.
	float shade = arms * (1.0 - smoothstep(0.18, 0.42, r));

	// The shock of a damage tick, running out to the rim.
	float shock_r = mix(0.2, 0.9, 1.0 - pow(1.0 - pulse, 2.0));
	float shock = (1.0 - smoothstep(0.0, 0.035, abs(r - shock_r))) * (1.0 - pulse);

	// The real reach: a ring, broken into dashes that run round with the wind.
	float dashes = smoothstep(0.3, 0.36, pnoise(vec2(turn * 14.0, 0.5), 14.0));
	float ring = smoothstep(0.9, 0.92, r) * (1.0 - smoothstep(0.975, 0.995, r)) * dashes;

	float bright = max(max(ring, shock), swirl * 0.6);
	ALBEDO = mix(dark_color, main_color, bright) * (1.0 + shock * 0.6);
	ALPHA = max(max(swirl * 0.55, shade * 0.4), max(shock * 0.9, ring * (0.75 + 0.25 * gust))) * grow;
}
