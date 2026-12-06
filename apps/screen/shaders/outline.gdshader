shader_type spatial;
render_mode unshaded, cull_front, shadows_disabled, ambient_light_disabled, fog_disabled;

// A thin outline around a fighter, so it stands out from the grass at a glance: drawn as an overlay
// (GeometryInstance3D.material_overlay) on every mesh of the body, it is the back faces of the mesh pushed out
// along their normals by a fixed number of pixels, so it stays as thin far away as up close.
// The normals are blended with the direction from the model's middle, so hard (flat shaded) edges do not
// open cracks in the outline.

uniform vec4 outline_color : source_color = vec4(0.05, 0.04, 0.03, 1.0);
uniform float width_px = 2.5;
// 0 = push along the mesh normal, 1 = push away from the model's middle.
uniform float round_normals = 0.35;

void vertex() {
	vec3 from_middle = VERTEX - vec3(0.0, 0.8, 0.0);
	vec3 n = normalize(mix(NORMAL, normalize(from_middle + vec3(1e-4)), round_normals));
	vec4 clip = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
	vec3 n_view = normalize(MODELVIEW_NORMAL_MATRIX * n);
	vec2 n_clip = (PROJECTION_MATRIX * vec4(n_view, 0.0)).xy;
	float len = length(n_clip);
	if (len > 1e-5) {
		clip.xy += n_clip / len * width_px * 2.0 / VIEWPORT_SIZE * clip.w;
	}
	POSITION = clip;
}

void fragment() {
	ALBEDO = outline_color.rgb;
}
