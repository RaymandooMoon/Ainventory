// Only the details object and its care profile have nested editable fields.
function changedDetails(before, after) {
  const changes = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] === after[key]) continue;
    if (key === 'care_profile' && after[key]) {
      const care = changedDetails(before[key] || {}, after[key]);
      if (Object.keys(care).length) changes[key] = care;
    } else {
      changes[key] = after[key] ?? null;
    }
  }
  return changes;
}

/** Compare form values, excluding fields omitted by the current lock rules. */
export function buildGarmentEditPatch(baseline, draft) {
  const patch = {};
  for (const [key, value] of Object.entries(draft)) {
    if (key === 'garment_details') {
      const details = changedDetails(baseline.garment_details || {}, value);
      if (Object.keys(details).length) patch.garment_details = details;
    } else if (value !== baseline[key]) {
      patch[key] = value;
    }
  }
  return patch;
}

/** A missing key preserves the current value. An explicit null removes it. */
export function mergeGarmentDetails(current, patch) {
  const merged = { ...current, ...patch };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null) delete merged[key];
  }
  if (patch?.care_profile && typeof patch.care_profile === 'object' && !Array.isArray(patch.care_profile)) {
    merged.care_profile = Object.fromEntries(
      Object.entries({ ...current?.care_profile, ...patch.care_profile }).filter(([, value]) => value !== null)
    );
  }
  return merged;
}
