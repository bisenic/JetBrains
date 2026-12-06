// Light blur of whatever is drawn behind this rect (the 3D arena under the lobby / phase screens).
// A small 3x3 Gaussian over a mip level of the screen copy: soft, cheap, no extra passes.
shader_type canvas_item;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float lod : hint_range(0.0, 4.0) = 1.5;  // mip level read: higher = softer
uniform float radius : hint_range(0.0, 8.0) = 2.5;  // tap spacing in screen pixels

void fragment() {
	vec2 d = SCREEN_PIXEL_SIZE * radius;
	vec3 c = textureLod(screen_tex, SCREEN_UV, lod).rgb * 4.0;
	c += textureLod(screen_tex, SCREEN_UV + vec2(d.x, 0.0), lod).rgb * 2.0;
	c += textureLod(screen_tex, SCREEN_UV - vec2(d.x, 0.0), lod).rgb * 2.0;
	c += textureLod(screen_tex, SCREEN_UV + vec2(0.0, d.y), lod).rgb * 2.0;
	c += textureLod(screen_tex, SCREEN_UV - vec2(0.0, d.y), lod).rgb * 2.0;
	c += textureLod(screen_tex, SCREEN_UV + d, lod).rgb;
	c += textureLod(screen_tex, SCREEN_UV - d, lod).rgb;
	c += textureLod(screen_tex, SCREEN_UV + vec2(d.x, -d.y), lod).rgb;
	c += textureLod(screen_tex, SCREEN_UV + vec2(-d.x, d.y), lod).rgb;
	COLOR = vec4(c / 16.0, 1.0);
}
