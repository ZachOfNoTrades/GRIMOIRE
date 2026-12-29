import { SegmentSet, TargetSegmentSet } from "../types/segment";

export enum CarriedField {
  Weight = "weight",
  Rpe = "rpe",
}

// Find the value a set should suggest in place of its prescribed one, or null when the prescription holds
// 1. Go back through the earlier sets of the same type, nearest first
// 2. Stop at the first one prescribed a different value, to avoid carrying onto back-off sets
// 3. Take the value logged on the first completed one, unless it matches the prescription
export function getCarriedValue(
  targetSet: TargetSegmentSet,
  targetSets: TargetSegmentSet[],
  loggedSets: SegmentSet[],
  field: CarriedField,
): number | null {
  const prescribedValue = targetSet[field];

  for (let setNumber = targetSet.set_number - 1; setNumber > 0; setNumber--) {
    const earlierTargetSet = targetSets.find((ts) => ts.is_warmup === targetSet.is_warmup && ts.set_number === setNumber); // Missing for a set added beyond the plan
    if (earlierTargetSet && earlierTargetSet[field] !== prescribedValue) return null;
    const loggedSet = loggedSets.find((s) => s.is_warmup === targetSet.is_warmup && s.set_number === setNumber);
    const loggedValue = loggedSet?.is_completed ? loggedSet[field] : null;
    if (loggedValue === null || loggedValue <= 0) continue; // A weight of 0 means none was logged
    return loggedValue === prescribedValue ? null : loggedValue;
  }
  return null;
}
