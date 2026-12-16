import { CRITICAL_IMPACT } from "./orbit.ts";

/** G·M/c² of the Earth, in metres: the Earth as a black hole would fit on a fingertip. */
export const EARTH_MASS_LENGTH = 0.004_435_028;
export const EARTH_MASS_KG = 5.972e24;
export const LIGHT_SPEED = 299_792_458;

/** Mass (as a length) of the hole whose dark disc looks `shadow` metres across its radius. */
export function massOfShadow(shadow: number): number {
  return shadow / CRITICAL_IMPACT;
}

export function shadowOfMass(mass: number): number {
  return mass * CRITICAL_IMPACT;
}

export function earths(mass: number): number {
  return mass / EARTH_MASS_LENGTH;
}

/**
 * Angular radius of the bright ring that something at distance `source` is bent into, for a
 * hole at distance `lens`. It falls to nothing as the source closes in on the hole: why a palm
 * just behind a black hole keeps its shape while the far wall wraps round it.
 */
export function ringAngle(mass: number, lens: number, source: number): number {
  return source <= lens ? 0 : Math.sqrt((4 * mass * (source - lens)) / (lens * source));
}
