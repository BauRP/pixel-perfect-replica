/** SoundWorld's explicitly user-authorized compatible velocity scale (2026-12-11).
 * This is a project choice, not a recovered original Fermata calibration.
 * No release or license approval is granted by this module. */
export const PROJECT_FERMATA_VELOCITY:readonly number[]=Object.freeze([4,12,20,28,36,44,52,60,68,76,84,92,100,108,116,124]);
export type FermataDecoderStatus="verified-original"|"verified-compatible-v1";
export function matchesProjectFermataVelocity(values:readonly number[]):boolean{
  return values.length===16&&PROJECT_FERMATA_VELOCITY.every((value,index)=>value===values[index]);
}
