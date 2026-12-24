// SpinFloat.js — Smoothly rotates and floats any mesh
let baseY = 0;
let time = 0;

function onStart(target, scene, api) {
  baseY = target.position.y;
  time = 0;
}

function onUpdate(target, dt, scene, api) {
  time += dt;
  target.rotation.y += dt * 1.1;
  target.position.y = baseY + Math.sin(time * 2.2) * 0.25;
}
