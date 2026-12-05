shader_type spatial;
render_mode unshaded, cull_back;

// Dark floor with a faint grid and a JetBrains-gradient glow towards the rim.
uniform float radius = 12.0;
uniform vec4 base_color : source_color = vec4(0.035, 0.03, 0.07, 1.0);
uniform vec4 grid_color : source_color = vec4(0.25, 0.2, 0.55, 1.0);
uniform vec4 c_pink : source_color = vec4(0.996, 0.157, 0.341, 1.0);   // #FE2857
uniform vec4 c_orange : source_color = vec4(0.988, 0.502, 0.114, 1.0); // #FC801D
uniform vec4 c_purple : source_color = vec4(0.498, 0.322, 1.0, 1.0);   // #7F52FF
uniform vec4 c_blue : source_color = vec4(0.031, 0.486, 0.98, 1.0);    // #087CFA
uniform float grid_m = 1.5;

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

vec3 jb_gradient(float t) {
	t = fract(t);
	float s = t * 4.0;
	if (s < 1.0) return mix(c_pink.rgb, c_orange.rgb, s);
	if (s < 2.0) return mix(c_orange.rgb, c_purple.rgb, s - 1.0);
	if (s < 3.0) return mix(c_purple.rgb, c_blue.rgb, s - 2.0);
	return mix(c_blue.rgb, c_pink.rgb, s - 3.0);
}

void fragment() {
	vec2 p = world_pos.xz;
	float r = length(p) / radius;
	float angle = atan(p.y, p.x) / 6.28318 + 0.5;

	vec2 g = abs(fract(p / grid_m + 0.5) - 0.5) * grid_m;
	float line = 1.0 - smoothstep(0.0, 0.03, min(g.x, g.y));

	vec3 rim = jb_gradient(angle);
	float rim_glow = smoothstep(0.72, 1.0, r);
	vec3 col = base_color.rgb;
	col += grid_color.rgb * line * 0.18 * (1.0 - r * 0.5);
	col = mix(col, rim * 0.35, rim_glow * 0.6);
	// Bright edge band: above 1.0 so the WorldEnvironment glow picks it up.
	float edge = smoothstep(0.965, 0.995, r);
	col += rim * edge * 2.2;
	ALBEDO = col;
}
