shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, depth_test_disabled, cull_disabled, shadows_disabled;
// depth_test_disabled: where the beam hits must always show, drawn over the grass and anything else in the way.

// The ground under Idea's laser: a charred strip as wide as the real hit band, with two molten tracks under the
// two eye beams (they start close together at the feet and spread towards the end). UV.x runs along the beam,
// UV.y across it. `heat` is 1 while the laser fires and falls to 0 as the ground cools after it; `pulse` flares
// on every damage tick; `fade` removes the whole strip at the end.

uniform vec3 hot_color : source_color = vec3(1.0, 0.4, 0.14);
uniform float length_m = 9.0;
uniform float width_m = 0.9;
uniform float track_start = 0.2;  // where the tracks are across the band (0 = centre, 1 = edge) at the feet
uniform float track_end = 0.8;    // ... and at the far end
uniform float heat : hint_range(0.0, 1.0) = 1.0;
uniform float pulse : hint_range(0.0, 1.0) = 0.0;
uniform float fade : hint_range(0.0, 1.0) = 1.0;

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
	vec2 p = vec2(UV.x * length_m, (UV.y - 0.5) * width_m);
	float across = abs(UV.y - 0.5) * 2.0;

	// Charred band with a ragged edge; it fades in after the feet and out at the tip.
	float rough = vnoise(p * vec2(1.6, 5.0)) * 0.6 + vnoise(p * vec2(5.0, 14.0) + 7.0) * 0.4;
	float charred = smoothstep(1.0, 0.5, across + (rough - 0.5) * 0.6);
	float ends = smoothstep(0.2, 0.9, p.x) * smoothstep(length_m, length_m - 0.5, p.x);

	// Molten tracks: heat flows along them, away from the shooter.
	float track = mix(track_start, track_end, UV.x);
	float flow = vnoise(vec2(p.x * 3.0 - TIME * 7.0, p.y * 9.0));
	float molten = smoothstep(0.2, 0.0, abs(across - track) + (flow - 0.5) * 0.2);
	float cracks = smoothstep(0.66, 0.85, vnoise(p * vec2(4.0, 11.0) + 3.0)) * charred * 0.35;
	float glow = clamp((molten + cracks) * heat * (0.7 + 0.6 * pulse), 0.0, 1.0);

	vec3 color = mix(vec3(0.06, 0.04, 0.03), hot_color * 1.25, glow);
	color += vec3(1.0, 0.8, 0.5) * smoothstep(0.8, 1.0, glow) * 0.5;
	ALBEDO = color;
	ALPHA = max(charred * 0.62, glow) * ends * fade;
}
