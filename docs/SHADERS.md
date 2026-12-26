# Surface shaders

A `*.pbr.glsl` file customises Babylon's PBR material. You change the surface; lighting, reflections, shadows, clear coat and fog still apply. Create one, then choose it under **Shader** in a material.

```glsl
// @name Rim glow
// @uniform color rim = #22d3ee "Rim colour"
// @uniform float power = 2.0 [0.5, 8] "Power"

void surface(inout Surface s) {
  float facing = clamp(dot(s.normal, s.viewDirection), 0.0, 1.0);
  s.emissive += rim * pow(1.0 - facing, power);
}
```

## Annotations

- `// @name Text`
- `// @uniform <type> <name> = <default> [min, max] "Label"`. Types: `float`, `int`, `bool`, `vec2`, `vec3`, `vec4`, `color`. Default, range and label are optional; an omitted default is 0, `false` or `#ffffff`. `bool` and `color` take no range. Vector defaults are written `0.1, 0.2`.
- `// @texture <name> "Label"`

They become material controls. Raw `uniform`, `varying` and `attribute` declarations are errors.

Uniform and texture names must be unique and must not:

- be a GLSL keyword or built-in function (`active`, `filter`, `mix`)
- start with `studio`, or be `time`, `vertex` or `surface`
- already exist in Babylon's PBR shader (`world`, `color`, `position`, `vAlbedoColor`; full list in `crates/studio-compile/src/babylon_names.txt`)

## Entry points

Define at least one. Helper functions may be placed anywhere outside them.

```glsl
void vertex(inout Vertex v)    // position, normal (object space), uv
void surface(inout Surface s)
```

| `Surface` field | Meaning |
| --- | --- |
| `vec3 albedo`, `vec3 emissive` | Linear colour |
| `float alpha`, `metallic`, `roughness` | 0 to 1 |
| `float occlusion` | 1 in the open, less in creases that light from all around does not reach |
| `vec3 normal` | World space |
| `vec2 uv`, `vec3 worldPosition`, `vec3 viewDirection` | Inputs; view direction points to the camera |

Fields arrive holding the material's own values, so multiply or add to keep them. `float time` (seconds), all uniforms and all textures are available in both functions. Colours arrive as linear `vec3`.

## Notes

- Assigning `s.alpha` turns on transparent blending. Use `discard` for hard cut-outs, which stay opaque and sort correctly.
- `vertex()` moves existing vertices and their shadows. Physics keeps the original shape.
- The language is GLSL ES 3.00.
- Structural errors come from the Rust compiler and the rest from your GPU driver; both show in the editor at your source line.

The starter has three examples: `Hologram`, `Dissolve` and `Water`.
