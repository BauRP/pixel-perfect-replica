/** Route-generation gate for ACTUAL Android YAMNet callbacks.
 *
 * Two headsets can share the same AudioDeviceInfo type. The Android native
 * classifier stamps each inference window with a monotonically increasing
 * mic-route generation; late callbacks from earlier devices are ignored.
 * Legacy callbacks without the field retain coarse source-based fencing.
 * This module only validates metadata, never stores audio.
 */
export type SoundRouteIdentity = Readonly<{
  source: string;
  routeGeneration?: number;
}>;
export type SoundRouteDecision = "first" | "same" | "changed" | "stale";

export class SoundRouteFence {
  private source: string | null = null;
  private generation: number | null = null;

  observe(value: SoundRouteIdentity): SoundRouteDecision {
    if (value.source!=="phoneMic" && value.source!=="headsetMic" && value.source!=="bluetoothMic")
      return "stale";
    const generation = value.routeGeneration;
    if (generation !== undefined &&
        (!Number.isSafeInteger(generation) || generation < 0))
      return "stale";
    // Once native route generations are observed, a generation-less late
    // callback must not downgrade the gate or reset confirmed YAMNet evidence.
    if (this.generation !== null && generation === undefined) return "stale";
    if(generation!==undefined&&this.generation!==null&&generation<this.generation)return "stale";
    if (this.source === null) {
      this.source=value.source;
      this.generation=generation ?? null;
      return "first";
    }
    // A late old-inference callback must not reset new confirmed evidence.
    if (generation !== undefined && this.generation !== null &&
        generation < this.generation) return "stale";
    // A versioned generation represents one physical route. Conflicting
    // source labels with that same generation cannot establish a new route.
    if(generation!==undefined&&generation===this.generation&&value.source!==this.source)
      return "stale";
    const changed = this.source !== value.source ||
      (generation !== undefined && generation !== this.generation);
    if (changed) {
      this.source=value.source;
      this.generation=generation ?? null;
      return "changed";
    }
    return "same";
  }

  /** Advance the physical-route fence immediately, before another YAMNet
   * result arrives. Preserve the generation floor when no source is known. */
  advanceGeneration(generation:unknown):boolean {
    if(typeof generation!=="number"||!Number.isSafeInteger(generation)||generation<0||
       (this.generation!==null&&generation<=this.generation))return false;
    this.source=null;
    this.generation=generation;
    return true;
  }

  reset():void {
    this.source=null;
    this.generation=null;
  }
}
