shader_type spatial;
render_mode world_vertex_coords;

// A tree or bush model swaying in a light wind. Looks like the model's own material (palette texture, fully
// rough); only the vertices move. The base never moves, the top leans with the gusts and the leaves shiver.
// With `use_leaves` the green parts also wear a texture of overlapping leaves and their bumps
// (tests/leaf_textures.gd), mapped from above and the sides by position on the tree (triplanar), so the model's
// own UVs (a palette) do not matter and the leaves move with the tree as it sways.
#include "res://shaders/wind.gdshaderinc"

uniform sampler2D albedo_tex : source_color, filter_linear;
uniform bool use_tex = true;
uniform vec4 albedo : source_color = vec4(1.0);
uniform float roughness = 1.0;
// How far (m) a point `sway_height` above the ground leans in a full gust.
uniform float sway = 0.12;
uniform float sway_height = 3.0;
// Small fast shiver (m) on top of the lean.
uniform float flutter = 0.025;
uniform bool use_leaves = false;
uniform sampler2D leaf_albedo : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D leaf_normal : hint_normal, filter_linear_mipmap, repeat_enable;
// Metres one copy of the leaf texture covers, and how strong its bumps are.
uniform float leaf_tile_m = 1.3;
uniform float leaf_bump = 0.7;
// The leaf texture's average colour (set by arena.gd): the detail is divided by it, so on average the crown
// keeps the palette's colour; `leaf_strength` is how much of its light and dark shows.
uniform vec3 leaf_mean = vec3(0.5);
uniform float leaf_strength = 0.6;

varying vec3 rest_pos;
varying vec3 rest_normal;

void vertex() {
	vec3 origin = NODE_POSITION_WORLD;
	rest_pos = VERTEX - origin;
	rest_normal = NORMAL;
	float h = max(VERTEX.y - origin.y, 0.0) / sway_height;
	float k = min(h * h, 2.0);
	float t = TIME * wind_speed;
	// The whole plant leans as one: a little all the time, more in a gust.
	float lean = (0.3 + 0.7 * wind_gust(origin.xz, t)) * sway * k;
	// The shiver depends only on where the vertex is, so split (flat shaded) vertices stay together.
	float phase = VERTEX.x * 2.3 + VERTEX.z * 1.7 + VERTEX.y * 1.3;
	float f = sin(t * 3.1 + phase) * flutter * min(k, 1.0);
	VERTEX.xz += wind_dir * lean + vec2(-wind_dir.y, wind_dir.x) * f;
	VERTEX.y += f * 0.5 - abs(lean) * h * 0.08;
}

void fragment() {
	vec4 c = albedo;
	if (use_tex) {
		c *= texture(albedo_tex, UV);
	}
	if (use_leaves) {
		// Leaves are the green parts of the palette; the trunk (brown) keeps its plain colour.
		float leaf = smoothstep(0.04, 0.12, c.g - max(c.r, c.b));
		if (leaf > 0.0) {
			vec3 n = normalize(rest_normal);
			vec3 bw = pow(abs(n), vec3(4.0));
			bw /= bw.x + bw.y + bw.z;
			vec3 p = rest_pos / leaf_tile_m;
			vec2 ux = p.zy;
			vec2 uy = p.xz;
			vec2 uz = p.xy;
			vec3 d = texture(leaf_albedo, ux).rgb * bw.x + texture(leaf_albedo, uy).rgb * bw.y
				+ texture(leaf_albedo, uz).rgb * bw.z;
			c.rgb *= mix(vec3(1.0), d / leaf_mean, leaf_strength * leaf);
			// Triplanar normal map, "whiteout" blend (Ben Golus).
			vec3 tx = texture(leaf_normal, ux).xyz * 2.0 - 1.0;
			vec3 ty = texture(leaf_normal, uy).xyz * 2.0 - 1.0;
			vec3 tz = texture(leaf_normal, uz).xyz * 2.0 - 1.0;
			tx.xy *= leaf_bump;
			ty.xy *= leaf_bump;
			tz.xy *= leaf_bump;
			tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
			ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
			tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
			vec3 wn = normalize(tx.zyx * bw.x + ty.xzy * bw.y + tz.xyz * bw.z);
			wn = normalize(mix(n, wn, leaf));
			NORMAL = normalize((VIEW_MATRIX * vec4(wn, 0.0)).xyz);
		}
	}
	ALBEDO = c.rgb;
	ROUGHNESS = roughness;
}
