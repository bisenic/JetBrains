shader_type spatial;
render_mode world_vertex_coords, cull_disabled;
// A squashed bug crumbles to black dust (BugRig.crumble). The mesh is the bug cut into shards: every vertex
// carries in CUSTOM0 its offset from the middle of its shard (xyz, model space) and a random number per shard (w).
// As `progress` goes 0 -> 1 the shards char black, let go one after another from the top down, scatter
// outward, tumble, fall to the ground and shrink to nothing.

uniform sampler2D albedo_tex : source_color, filter_nearest_mipmap;
uniform bool use_texture = false;
uniform float progress : hint_range(0.0, 1.0) = 0.0;
// World: the floor, the middle of the bug, metres per model unit, and how tall the bug stands above the floor.
uniform float ground_y = 0.0;
uniform vec3 centre = vec3(0.0);
uniform float size = 1.0;
uniform float top = 1.0;

varying float charred;

vec3 turn(vec3 v, vec3 axis, float angle) {
	return mix(axis * dot(axis, v), v, cos(angle)) + cross(axis, v) * sin(angle);
}

void vertex() {
	float seed = CUSTOM0.w;
	vec3 off = (MODEL_MATRIX * vec4(CUSTOM0.xyz, 0.0)).xyz;
	vec3 mid = VERTEX - off;
	float h = clamp((mid.y - ground_y) / max(top, 0.001), 0.0, 1.0);
	// When this shard lets go: the top first, each one a little early or late. Its fall takes 45% of the time.
	float start = (1.0 - h) * 0.3 + seed * 0.25;
	float t = clamp((progress - start) / 0.45, 0.0, 1.0);

	// Every bit has its own direction: mostly away from the middle, turned a random amount to the side.
	float seed2 = fract(seed * 91.7 + 0.37);
	vec3 away = vec3(mid.x - centre.x, 0.0, mid.z - centre.z);
	away = length(away) > 0.001 ? normalize(away) : vec3(1.0, 0.0, 0.0);
	away = turn(away, vec3(0.0, 1.0, 0.0), (seed2 - 0.5) * 2.4);
	vec3 p = mid + away * (size * t * (0.25 + 0.9 * seed2));
	// It hops up a little, then drops: gravity, down to the floor and no further.
	p.y = max(ground_y + 0.02, mid.y + size * ((0.2 + 0.7 * seed2) * t - 2.8 * t * t));

	vec3 axis = normalize(vec3(sin(seed * 37.0), cos(seed * 91.0), sin(seed * 53.0 + 1.0)));
	off = turn(off, axis, t * 11.0 * (seed - 0.5));
	// The bits stay whole while they fly and only fade to nothing at the very end.
	float left = 1.0 - smoothstep(0.7, 1.0, t);
	VERTEX = p + off * left;
	NORMAL = turn(NORMAL, axis, t * 11.0 * (seed - 0.5));
	// Black creeps over the whole body before it falls apart.
	charred = smoothstep(0.0, 0.3, progress * 1.6 - seed * 0.25);
}

void fragment() {
	vec3 base = use_texture ? texture(albedo_tex, UV).rgb : COLOR.rgb;
	ALBEDO = mix(base, vec3(0.012, 0.01, 0.014), charred);
	ROUGHNESS = 1.0;
	SPECULAR = mix(0.3, 0.0, charred);
}
