/** How fast the pace follows the measured frames, and how fast it makes up for what it owes. */
const FOLLOW = 0.1, REPAY = 0.08

/**
 * Evens out the time steps of the game. The browser shows pictures at regular intervals, but calls for them a few milliseconds early or
 * late. Steps of the measured length would make everything that moves tremble. No time is lost or added in the long run.
 */
export class Pacer {
  private pace = 0
  /** Measured, but not yet given to the game. */
  private owed = 0

  /** Seconds in, seconds out. */
  next(measured: number): number {
    // A hitch, a pause or another frame rate: begin anew instead of dragging it along.
    if (!this.pace || measured > this.pace * 2.5 || measured < this.pace * 0.35 || Math.abs(this.owed) > this.pace * 2) {
      this.pace = this.pace && measured > this.pace * 2.5 ? this.pace : measured
      this.owed = 0
      return measured
    }
    this.pace += (measured - this.pace) * FOLLOW
    this.owed += measured - this.pace
    const extra = this.owed * REPAY
    this.owed -= extra
    return this.pace + extra
  }
}
