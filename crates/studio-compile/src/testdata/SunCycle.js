// SunCycle.js — Attach to a Directional Light to animate sun direction & intensity
let angle = 0;

function onStart(target, scene, api) {
  angle = 0;
  api.log(api.entity.name + " SunCycle started.");
}

function onUpdate(target, dt, scene, api) {
  angle += dt * 0.45;
  const x = Math.cos(angle) * 0.75;
  const y = -Math.max(0.25, Math.abs(Math.sin(angle)));
  const z = Math.sin(angle) * 0.65;
  if (api.light && api.light.direction) {
    api.light.direction.set(x, y, z).normalize();
    api.light.intensity = 0.7 + 0.9 * Math.abs(Math.sin(angle));
  }
}
