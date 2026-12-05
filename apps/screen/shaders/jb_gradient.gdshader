shader_type spatial;
render_mode cull_back;

// Vertical JetBrains gradient (pink -> orange -> purple) with an emissive top band, for obstacles.
uniform vec4 c_bottom : source_color = vec4(0.498, 0.322, 1.0, 1.0); // #7F52FF
uniform vec4 c_middle : source_color = vec4(0.996, 0.157, 0.341, 1.0); // #FE2857
uniform vec4 c_top : source_color = vec4(0.988, 0.502, 0.114, 1.0);   // #FC801D
uniform float height = 1.4;
uniform float emission_strength = 0.18;

varying float local_y;

void vertex() {
	local_y = VERTEX.y / height + 0.5;
}

void fragment() {
	float t = clamp(local_y, 0.0, 1.0);
	vec3 col = t < 0.5 ? mix(c_bottom.rgb, c_middle.rgb, t * 2.0) : mix(c_middle.rgb, c_top.rgb, (t - 0.5) * 2.0);
	ALBEDO = col * 0.6;
	ROUGHNESS = 0.35;
	METALLIC = 0.1;
	float band = smoothstep(0.9, 1.0, t);
	EMISSION = col * (emission_strength + band * 1.1);
}
