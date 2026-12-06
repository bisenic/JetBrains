// Shared look of the cartoon water (ponds: water.gdshader, the sea: beach.gdshader): smooth and stylized,
// soft light patches with a thin curving outline drifting with the wind, no texture and no depth buffer.
//
// The techniques come from two shaders on godotshaders.com:
//  - "Toon Style 3D Water Shader - No textures needed" by Megalithium (CC0): smooth value noise, used to
//    wobble the foam, and sine waves that bend the coordinates before the pattern is read, so it sways.
//  - "Stylized Water Shader" by kmitt91 (MIT): two layers of noise scrolling different ways, added together
//    and cut into flat bands of colour.
// Rewritten for this game: gradient noise instead of value noise (no square artefacts when cut), soft
// anti-aliased band edges (fwidth) instead of hard if-steps.
// Needs wind.gdshaderinc included first.

vec2 toon_hash(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return fract(sin(p) * 43758.5453) * 2.0 - 1.0;
}

// Smooth gradient noise, about -0.7..0.7.
float toon_noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	float a = dot(toon_hash(i), f);
	float b = dot(toon_hash(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
	float c = dot(toon_hash(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
	float d = dot(toon_hash(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// The water pattern at ground spot p (metres, already divided by the pattern size): two noise layers
// drifting different ways over coordinates swayed by slow sines. About -1..1, 0 on average.
float toon_water_pattern(vec2 p, float t) {
	p += 0.3 * vec2(sin(p.y * 1.3 + t * 0.7), sin(p.x * 1.1 - t * 0.6));
	float a = toon_noise(p + wind_dir * t * 0.16);
	float b = toon_noise(p * 1.9 - vec2(-wind_dir.y, wind_dir.x) * t * 0.11 + 13.7);
	return (a + 0.6 * b) * 1.25;
}

// A soft step from 0 to 1 where v crosses `at`, about `soft` wide but never sharper than one pixel.
float toon_band(float v, float at, float soft) {
	float w = max(fwidth(v), soft);
	return smoothstep(at - w, at + w, v);
}

// 1 on a thin line where v crosses `at`, `width` wide in v, fading out smoothly over a pixel.
float toon_line(float v, float at, float width) {
	float w = fwidth(v);
	return 1.0 - smoothstep(width, width + w * 1.5, abs(v - at));
}

// Colour of the open water: `base` with faintly lighter patches, each with a thin light outline that curves
// and drifts like light on a gentle swell.
vec3 toon_water_surface(vec3 base, vec3 light, vec2 p, float t, float amount) {
	float s = toon_water_pattern(p, t);
	float blob = toon_band(s, 0.3, 0.03);
	float outline = toon_line(s, 0.3, 0.03);
	vec3 col = mix(base, light, blob * 0.16 * amount);
	return mix(col, light, outline * 0.7 * amount);
}
