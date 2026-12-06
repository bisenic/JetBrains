shader_type spatial;
render_mode world_vertex_coords, cull_disabled, diffuse_toon, specular_disabled;

// Grass blades (a MultiMesh of tufts, see grass_field.gd), after the ideas of 2Retr0's GodotGrass.
// - Wind: a seamless FBM noise texture scrolls over the world along the wind (Malido's "Stylized Multimesh Grass
//   Shader", CC0), read once per tuft, so gusts roll across the field as soft uneven waves.
// - Characters standing or walking in the grass push it away (movers).
// - Each blade bends around its root (UV2) by an angle that grows towards the tip, so it curves and keeps its
//   length instead of sliding sideways. The clump's flare (INSTANCE_CUSTOM.xy) bends it the same way.
// - Cartoon look: toon lighting (lit or in shade, with a soft edge), the colour in three soft bands from the
//   root to the tip, light roots so the meadow does not read as dark holes between the blades. The normals
//   still turn with the bend, so a gust shows as a lighter wave rolling over the field.
// UV.y is 0 at the root and 1 at the tip. The instance colour is the colour of the ground the tuft stands on
// (times its clump's shade), so the root melts into it.
#include "res://shaders/wind.gdshaderinc"

uniform sampler2D wind_noise : filter_linear, repeat_enable;
uniform float wind_noise_size = 0.045;
uniform float wind_noise_speed = 0.11;
// Bend at the tip (radians): always a little along the wind, more in a gust, plus a quick flutter.
uniform float rest_bend = 0.05;
uniform float wind_bend = 0.8;
uniform float flutter = 0.08;
// Colour from the root up: deep in the grass little light arrives, the tips are dry and yellow-green.
// The light end of the tree palette (#a8e866), so the grass tips match the crowns' sunny side.
uniform vec4 tip_tint : source_color = vec4(0.66, 0.91, 0.4, 1.0);
uniform float tip_mix = 0.45;
uniform float root_shade = 0.84;
uniform float root_dark = 0.15;
// 0 = each blade lit by its own normal, 1 = lit like flat ground. Low, so a gust that bends the field
// towards or away from the sun shows as a lighter or darker wave rolling over it.
uniform float normal_up = 0.3;
uniform float translucency = 0.35;
// Characters part the grass: xyz where one stands (or stood a moment ago), w how strongly (0..1).
// Filled by GrassField.set_movers(); the array is GrassField.MAX_MOVERS long.
uniform vec4 movers[24];
uniform int mover_count = 0;
uniform float mover_radius = 1.2;
// Bend at the tip (radians) of a blade right next to a character.
uniform float mover_bend = 1.25;

varying vec3 ground_col;

vec3 rotate_axis(vec3 v, vec3 axis, float a) {
	float c = cos(a);
	float s = sin(a);
	return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

void vertex() {
	vec3 origin = MODEL_MATRIX[3].xyz;
	vec3 root = (MODEL_MATRIX * vec4(UV2.x, 0.0, UV2.y, 1.0)).xyz;
	float t = TIME * wind_speed;
	vec2 uv = origin.xz * wind_noise_size - wind_dir * t * wind_noise_speed;
	float n = texture(wind_noise, uv).r;
	// A second, finer and faster reading breaks the big waves up.
	float fine = texture(wind_noise, uv * 3.1 + vec2(0.37, 0.11) - wind_dir * t * 0.07).r;
	float gust = clamp((n - 0.3) * 1.6 + (fine - 0.5) * 0.5, -0.3, 1.2);
	float stiff = INSTANCE_CUSTOM.w;
	float phase = INSTANCE_CUSTOM.z * 6.2832 + UV2.x * 13.0 + UV2.y * 7.0;
	float sway = sin(t * 4.0 + phase) * flutter * (0.6 + max(gust, 0.0));
	vec2 side = vec2(-wind_dir.y, wind_dir.x);
	vec2 push = (wind_dir * (rest_bend + gust * wind_bend + sway) + side * (fine - 0.5) * wind_bend * 0.4) * stiff
		+ INSTANCE_CUSTOM.xy;
	// Pushed away from every character close by, most right next to it.
	for (int i = 0; i < mover_count; i++) {
		vec2 away = root.xz - movers[i].xz;
		float dist = length(away);
		if (dist < mover_radius && abs(root.y - movers[i].y) < 1.5) {
			float k = 1.0 - dist / mover_radius;
			push += away / max(dist, 0.001) * k * k * (3.0 - 2.0 * k) * mover_bend * movers[i].w;
		}
	}
	float amount = min(length(push), 1.45);
	if (amount > 0.0001) {
		vec3 dir = vec3(push.x, 0.0, push.y) / length(push);
		vec3 axis = vec3(dir.z, 0.0, -dir.x);  // cross(up, dir): turning up about it tips it towards dir
		float a = amount * UV.y;
		VERTEX = root + rotate_axis(VERTEX - root, axis, a);
		NORMAL = rotate_axis(NORMAL, axis, a);
	}
	NORMAL = normalize(mix(NORMAL, vec3(0.0, 1.0, 0.0), normal_up));
	ground_col = COLOR.rgb;
}

void fragment() {
	float h = UV.y;
	// Both sides of a blade face the sky (a back face would otherwise get a normal pointing into the ground).
	vec3 nw = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz;
	nw.y = abs(nw.y);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);

	vec3 tip = mix(ground_col, tip_tint.rgb, tip_mix);
	// Three bands with soft edges: root, body, tip.
	vec3 col = mix(ground_col * root_shade, ground_col, smoothstep(0.2, 0.3, h));
	col = mix(col, tip, smoothstep(0.6, 0.72, h));
	// A faint midrib: the edges of the blade a touch darker than its middle.
	col *= 0.93 + 0.07 * (1.0 - abs(UV.x * 2.0 - 1.0));
	ALBEDO = col;
	ROUGHNESS = 1.0;
	// Deep in the tuft little sky light gets in.
	AO = mix(1.0 - root_dark, 1.0, smoothstep(0.0, 0.8, h));
	AO_LIGHT_AFFECT = 0.1;
	// Sun shining through the leaf from behind.
	BACKLIGHT = col * translucency * h;
}
