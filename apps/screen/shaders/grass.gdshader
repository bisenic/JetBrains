shader_type spatial;
render_mode world_vertex_coords, cull_disabled;

// Cartoon grass over the whole ground (a MultiMesh of tufts, see grass_field.gd). The wind is the method of
// Malido's "Stylized Multimesh Grass Shader" (godotshaders.com/shader/stylized-multimesh-grass-shader, CC0):
// a seamless FBM noise texture scrolls over the world along the wind and pushes every blade by what it reads
// there, so gusts roll across the field as soft uneven waves instead of everything swaying in step. On top of
// that the gusts lighten the tips, which is what shows from our steep camera.
// UV.y is 0 at the root and 1 at the tip. The instance colour is the colour of the ground the tuft stands on,
// so the root melts into it.
#include "res://shaders/wind.gdshaderinc"

uniform sampler2D wind_noise : filter_linear, repeat_enable;
uniform float wind_noise_size = 0.045;
uniform float wind_noise_speed = 0.11;
uniform float wind_strength = 0.34;
uniform vec4 tip_tint : source_color = vec4(0.62, 0.95, 0.36, 1.0);
uniform float tip_mix = 0.42;
uniform float gust_light = 0.2;
uniform float root_shade = 0.12;

varying vec3 ground_col;
varying float gust;

void vertex() {
	float t = TIME * wind_speed;
	// The tip reads the noise a moment later than the root, so a blade whips instead of tilting stiffly.
	vec2 uv = VERTEX.xz * wind_noise_size - wind_dir * (t - UV.y * 0.4) * wind_noise_speed;
	float n = texture(wind_noise, uv).r;
	// A second, finer and faster reading breaks the big waves up.
	float fine = texture(wind_noise, uv * 3.1 + vec2(0.37, 0.11) - wind_dir * t * 0.07).r;
	float push = (n - 0.3) * 1.5 + (fine - 0.5) * 0.5;
	float k = UV.y * UV.y;
	float shiver = sin(t * 5.0 + VERTEX.x * 3.1 + VERTEX.z * 2.7) * 0.06;
	VERTEX.xz += wind_dir * (push + shiver) * wind_strength * k;
	VERTEX.xz += vec2(-wind_dir.y, wind_dir.x) * (fine - 0.5) * wind_strength * 0.5 * k;
	VERTEX.y -= abs(push) * wind_strength * k * 0.35;
	// Lit like the flat ground under it, whatever way the blade faces.
	NORMAL = vec3(0.0, 1.0, 0.0);
	ground_col = COLOR.rgb;
	gust = smoothstep(0.35, 0.8, n);
}

void fragment() {
	float h = UV.y;
	vec3 tip = mix(ground_col, tip_tint.rgb, tip_mix);
	vec3 col = mix(ground_col * (1.0 - root_shade), tip, smoothstep(0.0, 0.85, h));
	col += vec3(0.8, 1.0, 0.5) * gust_light * gust * h;
	ALBEDO = col;
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;
	// Both sides are lit from above (do not flip the normal for back faces).
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
}
