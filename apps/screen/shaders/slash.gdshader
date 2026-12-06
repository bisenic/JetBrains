shader_type spatial;
render_mode unshaded, cull_disabled, blend_mix, depth_draw_never, shadows_disabled;

// A stylized sword slash: a crescent drawn on a flat ring sector (UV.x along the arc, UV.y 0 = inner, 1 = outer).
// The crescent is pointed at both ends, crisp and white on the outer edge, and breaks into speed streaks towards
// the inside. `sweep` draws it along the arc, `dissolve` eats it away again starting where the swing began.

uniform vec3 edge_color : source_color = vec3(0.0, 0.68, 0.85);
uniform vec3 core_color : source_color = vec3(1.0);
uniform float sweep : hint_range(0.0, 1.0) = 1.0;
uniform float dissolve : hint_range(0.0, 1.0) = 0.0;
uniform float flip : hint_range(0.0, 1.0) = 0.0;  // 1 = the swing goes the other way
uniform float seed = 0.0;

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void fragment() {
	float u = mix(UV.x, 1.0 - UV.x, flip);
	float v = UV.y;

	// Crescent: thickest a little after the middle of the swing, a point at each end.
	float thick = pow(sin(PI * pow(u, 1.25)), 0.7);
	float body = clamp((v - (1.0 - thick)) / max(thick, 0.001), 0.0, 1.0);
	float profile = pow(body, 1.6);

	// Streaks that run along the arc (long in u, thin in v).
	float streaks = vnoise(vec2(u * 5.0 + seed, v * 16.0 + seed * 3.0)) * 0.65
		+ vnoise(vec2(u * 11.0 - seed, v * 34.0 + seed)) * 0.35;

	float head = sweep * 1.15;
	float reveal = smoothstep(head, head - 0.12, u);
	float erode = dissolve * (1.5 - u * 0.5);
	float value = profile * reveal - (1.0 - streaks) * (0.25 + dissolve * 0.6) - erode;

	float core = smoothstep(0.35, 0.6, value);
	ALBEDO = mix(edge_color, core_color, core) * (1.0 + core * 0.5);
	ALPHA = smoothstep(0.0, 0.06, value) * mix(0.8, 1.0, core);
}
