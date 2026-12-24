import { ChromaticAberrationPostProcess, Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'

/** Cinematic orbit around a point, with extra lens distortion. Attach to a camera. */
export default class CameraOrbitFX extends Behaviour {
  /** Point to orbit. */
  target = new Vector3(0, 1.2, 0)
  /** Radians per second. @range -2 2 0.01 */
  speed = 0.28
  /** Strength of the colour fringing. @range 0 60 1 */
  aberration = 14

  private offset = new Vector3()

  onStart() {
    this.node.position.subtractToRef(this.target, this.offset)
    if (this.camera && this.aberration > 0) {
      const camera = this.camera
      const engine = this.scene.getEngine()
      const effect = new ChromaticAberrationPostProcess('CameraOrbitFX', engine.getRenderWidth(), engine.getRenderHeight(), 1, camera)
      effect.aberrationAmount = this.aberration
      effect.radialIntensity = 0.8
      this.onCleanup(() => effect.dispose(camera))
    }
  }

  onLateUpdate(dt: number) {
    const step = dt * this.speed
    const { x, z } = this.offset
    this.offset.x = x * Math.cos(step) - z * Math.sin(step)
    this.offset.z = x * Math.sin(step) + z * Math.cos(step)
    this.node.position.copyFrom(this.target).addInPlace(this.offset)
    this.node.lookAt(this.target)
  }
}
