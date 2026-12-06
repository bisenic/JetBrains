shader_type spatial;
render_mode cull_disabled, shadows_disabled;
// A fissure in the ground (Linter's slam). The mesh is a thin jagged strip; UV.x is how far along the slam it is
// (0 at the fighter, 1 at the far end). Only the part up to `reveal` is drawn, so the fissure can tear outward and
// later close again. `glow` lights it from inside for the moment of the strike.

uniform float reveal = 1.0;
uniform float glow = 0.0;
uniform vec3 color : source_color = vec3(0.05, 0.035, 0.03);
uniform vec3 glow_color : source_color = vec3(1.0, 0.7, 0.35);

void fragment() {
	if (UV.x > reveal) {
		discard;
	}
	ALBEDO = color;
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;
	EMISSION = glow_color * glow;
}
