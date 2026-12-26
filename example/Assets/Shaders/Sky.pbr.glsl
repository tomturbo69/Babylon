// @name Sky
// Photographs of a day, a sunset and a late evening, turned so that their sun stands where the game's sun stands.
// Emissive carries values from DayNight.ts: red = night, green = sunset, blue = compass direction of the sun in radians / 2 pi, plus 2 where the clouds are drawn as volumes and the photographs only give the blue behind them.
// @texture dayPhoto "Day"
// @texture duskPhoto "Sunset"
// @texture latePhoto "Late evening"

float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1, 0)), f.x), mix(skyHash(i + vec2(0, 1)), skyHash(i + vec2(1, 1)), f.x), f.y);
}
// Stars of one size class: most faint, a few bright, warm or cold, each a pixel or so wide however far one zooms.
vec3 starField(vec3 d, float fineness, float rare, float strength) {
  vec2 g = d.xz / (1.0 + d.y) * fineness, cell = floor(g);
  float own = skyHash(cell + fineness), wide = max(length(fwidth(g)) * 0.62, 0.012);
  if (own < rare) return vec3(0.0);
  vec2 at = 0.25 + 0.5 * vec2(skyHash(cell + 7.0), skyHash(cell + 19.0));
  float bright = (own - rare) / (1.0 - rare), off = length(fract(g) - at) / wide;
  bright = 0.12 + 0.88 * bright * bright * bright;
  float twinkle = 0.82 + 0.18 * sin(time * (2.0 + 5.0 * fract(own * 77.0)) + own * 400.0);
  return mix(vec3(1.0, 0.80, 0.62), vec3(0.72, 0.84, 1.0), fract(own * 311.0)) * bright * strength * twinkle * exp(-off * off * 1.6);
}
vec3 milkyWay(vec3 d) {
  float across = dot(d, normalize(vec3(0.62, 0.35, -0.70)));
  vec2 g = d.xz / (1.0 + d.y) * 5.0;
  float dust = skyNoise(g) * 0.55 + skyNoise(g * 2.7) * 0.3 + skyNoise(g * 6.1) * 0.15;
  return vec3(0.040, 0.038, 0.055) * exp(-across * across * 26.0) * smoothstep(0.25, 0.8, dust);
}

void surface(inout Surface s) {
  // The colour carries the weather: red falls from 1 to 0 as clouds close in, green is a flash of lightning.
  float overcast = clamp(1.0 - s.albedo.r, 0.0, 1.0), bolt = s.albedo.g * overcast;
  float night = clamp(s.emissive.r, 0.0, 1.0), sunset = clamp(s.emissive.g, 0.0, 1.0), turn = s.emissive.b, clean = step(1.5, turn);
  turn -= 2.0 * clean;
  vec3 d = -normalize(s.viewDirection);
  float h = max(d.y, 0.0);
  // Mipmaps would show a line where the angle wraps round.
  float u = atan(d.x, d.z) / 6.2831853 - turn, v = clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.004, 0.996);
  vec3 day = pow(textureLod(dayPhoto, vec2(u + 0.5947, v), 0.0).rgb, vec3(1.08)) * vec3(0.95, 1.0, 1.06);
  // Without its clouds: blue that pales towards the horizon.
  day = mix(day, mix(vec3(0.50, 0.66, 0.82), vec3(0.085, 0.215, 0.52), pow(h, 0.42)) * 1.02, clean * 0.94);
  vec3 dusk = textureLod(duskPhoto, vec2(u + 0.6900, v), 0.0).rgb;
  // Miami: the haze over the sea takes the whole scale from gold through pink to violet.
  float toSun = 0.5 + 0.5 * cos(u * 6.2831853);
  vec3 glow = mix(vec3(1.10, 0.80, 0.82), vec3(1.12, 0.62, 0.36), toSun * smoothstep(0.45, 0.0, h));
  dusk = max(mix(vec3(dot(dusk, vec3(0.2126, 0.7152, 0.0722))), dusk, 1.55), 0.0);
  // The photograph is burnt out round the sun; hold the brightest parts back so that they keep their colour.
  dusk /= 1.0 + 0.55 * max(dusk.r, max(dusk.g, dusk.b)) * toSun;
  dusk *= mix(glow, vec3(0.70, 0.86, 1.12), smoothstep(0.05, 0.75, h));
  vec3 late = textureLod(latePhoto, vec2(u + 0.5950, v), 0.0).rgb * mix(vec3(0.95, 0.48, 0.62), vec3(0.42, 0.40, 0.85), smoothstep(0.0, 0.5, h)) * 0.55;
  vec3 dark = mix(vec3(0.062, 0.042, 0.082), vec3(0.010, 0.014, 0.038), pow(h, 0.45));

  vec3 c = mix(day, dusk, smoothstep(0.0, 0.7, sunset));
  c = mix(c, late, smoothstep(0.02, 0.5, night));
  c = mix(c, dark, smoothstep(0.45, 1.0, night));
  float low = smoothstep(0.0, 0.05, h);
  // The sun itself, at the height DayNight.ts gives it. Low down the haze turns it orange.
  float high = max(0.1, 1.12 * sin(clamp((turn * 2.0 - 0.55) / 0.9, 0.0, 1.0) * 3.14159265)), side = turn * 6.2831853;
  float off = acos(clamp(dot(d, vec3(sin(side) * cos(high), sin(high), cos(side) * cos(high))), -1.0, 1.0));
  vec3 sunColor = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.93, 0.82), smoothstep(0.12, 0.6, high));
  float up = 1.0 - smoothstep(0.25, 0.8, night);
  c += sunColor * up * (9.0 * smoothstep(0.024, 0.019, off) + 0.45 * exp(-off * 14.0) + 0.14 * exp(-off * 3.5));
  float deep = smoothstep(0.6, 1.0, night);
  if (deep > 0.0) {
    // The clouds of the day photograph, lit from below by the city and from above by the moon.
    float veil = smoothstep(0.62, 0.98, day.r / max(day.b, 0.01)) * smoothstep(0.02, 0.12, h) * (1.0 - clean);
    // Where DayNight.ts puts the moonlight.
    const vec3 moonAt = vec3(-0.19209, 0.78333, -0.59119);
    float away = acos(clamp(dot(d, moonAt), -1.0, 1.0));
    c += (starField(d, 70.0, 0.945, 0.9) + starField(d, 150.0, 0.90, 0.32)) * low * smoothstep(0.02, 0.35, h) * (1.0 - 0.9 * veil) * deep;
    c += milkyWay(d) * (1.0 - veil) * h * deep;
    c = mix(c, vec3(0.050, 0.034, 0.055) * (1.1 - 0.7 * h) + vec3(0.13, 0.14, 0.17) * exp(-away * 3.2), veil * 0.7 * deep);
    // The moon: seas, a softly shaded edge and a halo in the damp air.
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), moonAt)), north = cross(moonAt, east);
    vec2 m = vec2(dot(d, east), dot(d, north)) / 0.0165;
    float disc = smoothstep(1.03, 0.97, length(m)) * step(away, 0.5);
    vec2 bent = mat2(0.80, 0.60, -0.60, 0.80) * m + 0.35 * vec2(skyNoise(m * 2.9 + 3.0), skyNoise(m * 2.9 + 21.0));
    float seas = smoothstep(0.40, 0.66, skyNoise(bent * 1.9 + 4.0) * 0.55 + skyNoise(bent.yx * 4.1 + 9.0) * 0.27 + skyNoise(bent * 9.7) * 0.18);
    vec3 face = vec3(1.0, 0.97, 0.90) * (1.0 - 0.42 * seas) * (0.88 + 0.12 * skyNoise(m * 11.0)) * (0.72 + 0.28 * sqrt(max(1.0 - dot(m, m), 0.0)));
    c = mix(c, face * 1.7, disc * (1.0 - 0.55 * veil) * deep);
    c += vec3(0.62, 0.68, 0.85) * (0.20 * exp(-away * 26.0) + 0.045 * exp(-away * 5.0)) * (1.0 - disc) * deep;
  }
  // Rain clouds swallow sun, stars and colour, and move a little.
  float bank = textureLod(dayPhoto, vec2(u + 0.5947 + time * 0.0006, max(v * 0.8, 0.12)), 2.0).g;
  vec3 cloud = mix(vec3(0.24, 0.27, 0.31), vec3(0.42, 0.45, 0.49), smoothstep(0.2, 0.9, bank)) * mix(1.0, 0.075, night) * mix(1.0, 0.8, sunset) * mix(1.15, 0.8, h);
  // Far away the land takes the colour of the haze, and so does the sky where it meets it. Blue carries that colour, three times eight bits; 1 means none.
  if (s.albedo.b > 1.5) {
    float bits = floor(s.albedo.b + 0.5);
    vec3 haze = vec3(floor(bits / 65536.0), floor(mod(bits, 65536.0) / 256.0), mod(bits, 256.0)) / 255.0;
    c = mix(c, haze * haze, (0.55 * exp(-max(d.y, 0.0) * 26.0) + 0.45 * exp(-max(d.y, 0.0) * 6.5)) * (1.0 - overcast));
  }
  c = mix(c, cloud, overcast * 0.94) + vec3(0.55, 0.60, 0.75) * bolt * (0.3 + bank);
  s.albedo = vec3(0.0);
  s.metallic = 1.0;
  s.roughness = 1.0;
  s.emissive = c;
}
