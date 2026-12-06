shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, depth_test_disabled, cull_disabled, shadows_disabled;
// The flash of a hit (ImpactView): a spiky comic-book star that bursts open and burns out, with a thin ring
// racing out past its points. Always faces the camera. `progress` goes 0 -> 1 over the life of the hit.

uniform vec3 core : source_color = vec3(1.0, 1.0, 1.0);
uniform vec3 tint : source_color = vec3(1.0, 0.75, 0.2);
uniform float progress : hint_range(0.0, 1.0) = 0.0;
uniform float spikes = 8.0;
// Turns the star, so two hits never look the same.
uniform float turn = 0.0;
uniform float energy = 3.0;

void vertex() {
	// Billboard that keeps the node's scale.
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
	MODELVIEW_MATRIX = MODELVIEW_MATRIX * mat4(
		vec4(length(MODEL_MATRIX[0].xyz), 0.0, 0.0, 0.0),
		vec4(0.0, length(MODEL_MATRIX[1].xyz), 0.0, 0.0),
		vec4(0.0, 0.0, length(MODEL_MATRIX[2].xyz), 0.0),
		vec4(0.0, 0.0, 0.0, 1.0));
	MODELVIEW_NORMAL_MATRIX = mat3(MODELVIEW_MATRIX);
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float a = atan(p.y, p.x) + turn;
	// It opens fast and then holds: most of the growth is in the first third.
	float open = 1.0 - pow(1.0 - progress, 4.0);
	float fade = 1.0 - smoothstep(0.35, 1.0, progress);

	// Long and short points take turns.
	float wave = abs(cos(a * spikes * 0.5));
	float point = pow(wave, 5.0);
	float longer = 0.55 + 0.45 * step(0.0, cos(a * spikes * 0.5) * sin(a * spikes * 0.25 + 0.4));
	float edge = (0.16 + 0.78 * point * longer) * open;
	float star = 1.0 - smoothstep(edge * 0.55, edge, r);
	// As it burns out the points thin from the inside: a hollow star, then nothing.
	float hollow = smoothstep(0.0, 0.5, progress - 0.35) * (1.0 - smoothstep(edge * 0.2, edge * 0.75, r));
	star = max(star - hollow, 0.0);
	float heart = 1.0 - smoothstep(0.0, 0.3 * open + 0.02, r);

	float ring_r = 0.25 + 0.7 * open;
	float ring = (1.0 - smoothstep(0.0, 0.05, abs(r - ring_r))) * (1.0 - progress);

	vec3 color = mix(tint, core, clamp(heart * 1.3 + star * 0.25, 0.0, 1.0));
	float light = (star + heart * 0.8) * fade + ring * 0.7;
	ALBEDO = color * energy * light;
	ALPHA = clamp(light, 0.0, 1.0);
}
