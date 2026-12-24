// CameraOrbitFX.js — Attach to Main Camera for cinematic orbit & post-processing
function onStart(camera, scene, api) {
  api.log("CameraOrbitFX active on " + api.entity.name);
  if (camera && camera.attachPostProcess) {
    const pp = new BABYLON.ChromaticAberrationPostProcess("CamChromaticFX", 1024, 1024, 1.0, camera);
    pp.aberrationAmount = 14;
    pp.radialIntensity = 0.8;
    api.registerCleanup(() => pp.dispose(camera));
  }
}

function onUpdate(camera, dt, scene, api) {
  if (camera && typeof camera.alpha === "number") {
    camera.alpha += dt * 0.28;
  }
}
