import { TripStatus } from "./TripState.ts";

/**
 * Defines all allowed state transitions
 * If it's not here → it is ILLEGAL
 */
export const TripTransitions: Record<TripStatus, TripStatus[]> = {
  [TripStatus.SCHEDULED]: [
    TripStatus.BOARDING,
    TripStatus.CANCELLED,
  ],

  [TripStatus.BOARDING]: [
    TripStatus.ACTIVE,
    TripStatus.COMPLETED,
    TripStatus.CANCELLED,
  ],

  [TripStatus.ACTIVE]: [
    TripStatus.AT_STOP,
    TripStatus.COMPLETED,
    TripStatus.CANCELLED,
  ],

  [TripStatus.AT_STOP]: [
    TripStatus.ACTIVE,
    TripStatus.COMPLETED,
    TripStatus.CANCELLED,
  ],

  [TripStatus.COMPLETED]: [],
  [TripStatus.CANCELLED]: [],
};

/**
 * Validates transition
 */
export function canTransition(
  from: TripStatus,
  to: TripStatus
): boolean {
  return TripTransitions[from].includes(to);
}

/**
 * HARD GUARD (use this everywhere in engine)
 */
export function assertValidTransition(
  from: TripStatus,
  to: TripStatus
): void {
  if (!canTransition(from, to)) {
    throw new Error(
      `INVALID TRIP TRANSITION: ${from} → ${to}`
    );
  }
}