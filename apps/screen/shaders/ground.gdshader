shader_type spatial;
render_mode cull_back, diffuse_toon, specular_disabled;

// Grassy ground under the grass blades: the ground colour times a texture of tiny blades
// (assets/models/terrain/ground/meadow_detail.png, made by tests/ground_texture.gd), read at two sizes so the
// tiling does not show, with slow lighter and darker patches over it. Only on faces looking up: the sides of
// the raised ground keep the plain colour. Lit like the grass blades (toon), so the ground between the tufts
// reads as more of the same grass and not as a darker floor.

uniform vec4 color : source_color = vec4(0.3, 0.5, 0.2, 1.0);
uniform sampler2D detail : source_color, filter_linear_mipmap, repeat_enable;
// The texture's average colour (set by arena.gd): the detail is divided by it, so on average it changes nothing.
uniform vec3 detail_mean = vec3(0.5);
// How much of the texture's light and dark shows (0 = plain colour).
uniform float detail_strength = 0.4;
uniform sampler2D patches : filter_linear, repeat_enable;
// Metres one copy of the texture covers.
uniform float tile_m = 1.8;
uniform float patch_size_m = 22.0;
uniform float patch_strength = 0.1;

varying vec3 world_pos;
varying vec3 world_normal;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec2 p = world_pos.xz;
	vec3 d = mix(texture(detail, p / tile_m).rgb, texture(detail, p / (tile_m * 2.63) + vec2(0.37, 0.71)).rgb, 0.35);
	float big = texture(patches, p / patch_size_m).r;
	vec3 col = color.rgb * mix(vec3(1.0), d / detail_mean, detail_strength)
		* (1.0 + (big - 0.5) * 2.0 * patch_strength);
	float top = smoothstep(0.6, 0.85, world_normal.y);
	ALBEDO = mix(color.rgb, col, top);
	ROUGHNESS = 1.0;
}
