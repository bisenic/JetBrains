// One wind for everything that moves in it (trees, bushes, grass, water), so gusts cross the map together.
// Every material that includes this keeps the same defaults: change the wind here.
uniform vec2 wind_dir = vec2(0.87, 0.5);
uniform float wind_speed = 1.0;

// Gust strength at a spot on the ground, about -1..1: slow wide waves travelling along the wind.
float wind_gust(vec2 p, float t) {
	float along = dot(p, wind_dir);
	float across = dot(p, vec2(-wind_dir.y, wind_dir.x));
	float w = sin(along * 0.22 - t * 1.1 + sin(across * 0.13 + t * 0.3) * 1.5);
	w += 0.5 * sin(along * 0.57 - t * 1.9 + across * 0.21);
	return w / 1.5;
}
