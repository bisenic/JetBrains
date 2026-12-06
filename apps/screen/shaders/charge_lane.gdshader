shader_type spatial;
render_mode unshaded, cull_disabled, shadows_disabled, depth_draw_never, blend_mix;
// The warning lane on the ground in front of a titan that winds up its charge (EnemyView). UV.x runs along the
// lane (0 at the titan, 1 at the far end), UV.y across it. It fills up as `fill` goes 0 -> 1, with arrows that
// run away from the titan.

uniform vec3 color : source_color = vec3(1.0, 0.25, 0.12);
uniform float fill : hint_range(0.0, 1.0) = 0.0;
uniform float fade : hint_range(0.0, 1.0) = 1.0;
// Lane length / lane width, so the arrows keep their shape.
uniform float aspect = 5.0;

void fragment() {
	float across = abs(UV.y - 0.5) * 2.0;
	float edge = 1.0 - smoothstep(0.75, 1.0, across);
	float rim = smoothstep(0.7, 0.85, across) * (1.0 - smoothstep(0.9, 1.0, across));
	float arrows = step(0.55, fract(UV.x * aspect * 0.8 + across * 0.5 - TIME * 2.5));
	float filled = 1.0 - smoothstep(fill - 0.02, fill + 0.02, UV.x);
	float far = 1.0 - smoothstep(0.75, 1.0, UV.x);
	float near = smoothstep(0.0, 0.06, UV.x);
	ALBEDO = color * (1.0 + 0.6 * arrows);
	ALPHA = fade * near * far * (edge * (0.12 + filled * (0.2 + 0.25 * arrows)) + rim * 0.5);
}
