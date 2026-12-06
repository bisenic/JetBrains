shader_type spatial;
render_mode unshaded, cull_disabled, blend_mix, depth_draw_never, shadows_disabled;

// One arc of wind whipping round a stylized tornado: a comet drawn on a curved band (UV.x along the arc, 1 = the
// leading end; UV.y across it). Thin tail, fat rounded head, a glowing white line through the middle.
// `life` (0..1..0) swells it in and thins it away again.

uniform vec3 main_color : source_color = vec3(0.78, 0.82, 1.0);
uniform vec3 core_color : source_color = vec3(1.0);
uniform float core_energy = 1.6;
uniform float life : hint_range(0.0, 1.0) = 1.0;
uniform float opacity = 1.0;

void fragment() {
	float u = UV.x;
	float d = abs(UV.y - 0.5) * 2.0;
	float thick = smoothstep(0.0, 0.8, u) * (1.0 - smoothstep(0.86, 1.0, u)) * life;
	float core = (1.0 - smoothstep(thick * 0.3, thick * 0.3 + 0.04, d)) * smoothstep(0.25, 0.5, u);
	ALBEDO = mix(main_color, core_color * core_energy, core);
	ALPHA = (1.0 - smoothstep(thick - 0.06, thick, d)) * step(0.02, thick) * opacity;
}
