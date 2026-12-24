// PulseGlow.js — Pulses a PBR material's emissive color
let t = 0;

function onStart(target, scene, api) {
  t = 0;
}

function onUpdate(target, dt, scene, api) {
  t += dt * 3.0;
  if (target.material && target.material.emissiveColor) {
    const s = 0.5 + 0.5 * Math.sin(t);
    target.material.emissiveColor.set(0.05, 0.35 * s + 0.15, 0.75 * s + 0.2);
  }
}
