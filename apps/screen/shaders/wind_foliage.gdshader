shader_type spatial;
render_mode world_vertex_coords;

// A tree or bush model swaying in a light wind. Looks like the model's own material (palette texture, fully
// rough); only the vertices move. The base never moves, the top leans with the gusts and the leaves shiver.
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

void vertex() {
	vec3 origin = NODE_POSITION_WORLD;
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
	ALBEDO = c.rgb;
	ROUGHNESS = roughness;
}
