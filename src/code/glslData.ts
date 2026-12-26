/** Names known to the GLSL mode: [signature or type, description]. */
export type Docs = Record<string, readonly [detail: string, info: string]>

export const surfaceFields: Docs = {
  albedo: ['vec3', 'Base colour, linear. Starts with the material colour and texture.'],
  alpha: ['float', 'Opacity from 0 to 1.'],
  metallic: ['float', '0 for dielectrics, 1 for metals.'],
  roughness: ['float', '0 is a mirror, 1 is fully matte.'],
  occlusion: ['float', 'Light from all around that arrives, 0 in deep creases, 1 in the open.'],
  normal: ['vec3', 'World-space normal, normalised.'],
  emissive: ['vec3', 'Light given off by the surface, linear. Values above 1 bloom.'],
  uv: ['vec2', 'First texture coordinate set.'],
  worldPosition: ['vec3', 'World-space position of the fragment.'],
  viewDirection: ['vec3', 'Unit vector from the surface towards the camera.'],
}
export const vertexFields: Docs = {
  position: ['vec3', 'Object-space position.'],
  normal: ['vec3', 'Object-space normal.'],
  uv: ['vec2', 'First texture coordinate set.'],
}
export const globals: Docs = { time: ['float', 'Seconds since the scene started. Available in both stages.'] }

export const annotations: Docs = {
  '@name': ['// @name Hologram', 'Name shown in the inspector.'],
  '@uniform': ['// @uniform float density = 40.0 [0, 200] "Density"', 'Material parameter. Types: float, int, bool, vec2, vec3, vec4, color. The range and label are optional.'],
  '@texture': ['// @texture noiseMap "Noise"', 'Texture slot, available as a sampler2D.'],
}

export const types = ['void', 'bool', 'int', 'uint', 'float', 'vec2', 'vec3', 'vec4', 'bvec2', 'bvec3', 'bvec4', 'ivec2', 'ivec3', 'ivec4', 'uvec2', 'uvec3', 'uvec4',
  'mat2', 'mat3', 'mat4', 'mat2x3', 'mat2x4', 'mat3x2', 'mat3x4', 'mat4x2', 'mat4x3', 'sampler2D', 'samplerCube', 'sampler3D', 'sampler2DArray', 'sampler2DShadow', 'Surface', 'Vertex']
export const keywords = ['if', 'else', 'for', 'while', 'do', 'return', 'break', 'continue', 'discard', 'switch', 'case', 'default', 'struct', 'const', 'in', 'out', 'inout',
  'uniform', 'varying', 'attribute', 'flat', 'smooth', 'layout', 'precision', 'highp', 'mediump', 'lowp', 'invariant']
export const variables = ['gl_FragCoord', 'gl_FrontFacing', 'gl_PointCoord', 'gl_VertexID', 'gl_InstanceID']

export const functions: Docs = {
  radians: ['T radians(T degrees)', 'Degrees to radians.'], degrees: ['T degrees(T radians)', 'Radians to degrees.'],
  sin: ['T sin(T angle)', 'Sine.'], cos: ['T cos(T angle)', 'Cosine.'], tan: ['T tan(T angle)', 'Tangent.'],
  asin: ['T asin(T x)', 'Arc sine.'], acos: ['T acos(T x)', 'Arc cosine.'], atan: ['T atan(T y, T x)', 'Arc tangent of y/x; the one-argument form takes the ratio.'],
  sinh: ['T sinh(T x)', 'Hyperbolic sine.'], cosh: ['T cosh(T x)', 'Hyperbolic cosine.'], tanh: ['T tanh(T x)', 'Hyperbolic tangent.'],
  pow: ['T pow(T x, T y)', 'x to the power y. Undefined for x < 0.'], exp: ['T exp(T x)', 'e to the power x.'], log: ['T log(T x)', 'Natural logarithm.'],
  exp2: ['T exp2(T x)', '2 to the power x.'], log2: ['T log2(T x)', 'Base-2 logarithm.'], sqrt: ['T sqrt(T x)', 'Square root.'], inversesqrt: ['T inversesqrt(T x)', '1 / sqrt(x).'],
  abs: ['T abs(T x)', 'Absolute value.'], sign: ['T sign(T x)', '-1, 0 or 1.'], floor: ['T floor(T x)', 'Round down.'], ceil: ['T ceil(T x)', 'Round up.'],
  round: ['T round(T x)', 'Round to nearest.'], trunc: ['T trunc(T x)', 'Drop the fraction.'], fract: ['T fract(T x)', 'x - floor(x).'], mod: ['T mod(T x, T y)', 'x - y * floor(x / y).'],
  min: ['T min(T a, T b)', 'Smaller value.'], max: ['T max(T a, T b)', 'Larger value.'], clamp: ['T clamp(T x, T low, T high)', 'Limit x to a range.'],
  mix: ['T mix(T a, T b, T t)', 'Linear blend from a to b.'], step: ['T step(T edge, T x)', '0 if x < edge, else 1.'], smoothstep: ['T smoothstep(T e0, T e1, T x)', 'Smooth 0 to 1 transition between two edges.'],
  length: ['float length(vec v)', 'Vector length.'], distance: ['float distance(vec a, vec b)', 'Distance between points.'], dot: ['float dot(vec a, vec b)', 'Dot product.'],
  cross: ['vec3 cross(vec3 a, vec3 b)', 'Cross product.'], normalize: ['vec normalize(vec v)', 'Unit vector.'], faceforward: ['vec faceforward(vec N, vec I, vec Nref)', 'N turned to face away from I.'],
  reflect: ['vec reflect(vec I, vec N)', 'Reflection of I about N.'], refract: ['vec refract(vec I, vec N, float eta)', 'Refraction of I.'],
  transpose: ['mat transpose(mat m)', 'Transposed matrix.'], inverse: ['mat inverse(mat m)', 'Inverse matrix.'], determinant: ['float determinant(mat m)', 'Determinant.'], outerProduct: ['mat outerProduct(vec c, vec r)', 'Outer product.'],
  lessThan: ['bvec lessThan(vec a, vec b)', 'Per-component a < b.'], greaterThan: ['bvec greaterThan(vec a, vec b)', 'Per-component a > b.'], equal: ['bvec equal(vec a, vec b)', 'Per-component a == b.'],
  any: ['bool any(bvec v)', 'True if any component is.'], all: ['bool all(bvec v)', 'True if all components are.'], not: ['bvec not(bvec v)', 'Per-component negation.'],
  isnan: ['bvec isnan(T x)', 'Tests for NaN.'], isinf: ['bvec isinf(T x)', 'Tests for infinity.'],
  texture: ['vec4 texture(sampler2D s, vec2 uv)', 'Sample a texture.'], textureLod: ['vec4 textureLod(sampler2D s, vec2 uv, float lod)', 'Sample a given mip level. Use this in vertex().'],
  textureSize: ['ivec2 textureSize(sampler2D s, int lod)', 'Size in texels.'], texelFetch: ['vec4 texelFetch(sampler2D s, ivec2 p, int lod)', 'Read one texel, unfiltered.'], textureGrad: ['vec4 textureGrad(sampler2D s, vec2 uv, vec2 dx, vec2 dy)', 'Sample with explicit gradients.'],
  dFdx: ['T dFdx(T p)', 'Screen-space x derivative. Only in surface().'], dFdy: ['T dFdy(T p)', 'Screen-space y derivative. Only in surface().'], fwidth: ['T fwidth(T p)', 'abs(dFdx(p)) + abs(dFdy(p)). Only in surface().'],
}
