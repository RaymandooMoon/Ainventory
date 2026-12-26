export type AcquisitionType =
  | 'existing'
  | 'new_offline_tag'
  | 'new_online_url'
  | 'new_online_capture';

export interface MeasurementEntry {
  key: string;
  label: string;
  value: number;
  unit: string;
}

export interface OfficialMeasurementsPayload {
  unit: 'cm' | 'mm';
  selected_size: string;
  metrics: Record<string, number>;
  size_chart: Record<string, Record<string, number>>;
}

export const ACQUISITION_TYPES: readonly AcquisitionType[];
export const OFFICIAL_LOCKED_FIELD_KEYS: readonly string[];
export const PERSONAL_EDITABLE_LOCKED_FIELDS: readonly string[];

export function normalizeAcquisitionType(raw?: unknown): AcquisitionType;
export function isOfficialAcquisitionType(raw?: unknown): boolean;
export function getAcquisitionBadgeLabel(type?: unknown, lang?: string): string;
export function normalizeBarcodeValue(raw?: unknown): string;
export function normalizeSizeLabel(raw?: unknown): string;
export function sanitizeSingleSizeMeasurements(raw?: unknown): Record<string, number>;
export function sanitizeOfficialSizeChart(
  rawChart?: unknown
): Record<string, Record<string, number>>;
export function normalizeAvailableSizes(
  rawSizes?: unknown,
  sizeChart?: Record<string, Record<string, number>>
): string[];
export function extractSizeMeasurements(
  sizeChart?: Record<string, Record<string, number>>,
  selectedSize?: unknown
): Record<string, number>;
export function normalizeOfficialMeasurementsPayload(
  raw?: unknown
): OfficialMeasurementsPayload;
export function formatMeasurementEntries(
  rawMeasurements?: unknown,
  lang?: string
): MeasurementEntry[];
export function parseLockedFields(rawLockedFields?: unknown): string[] | null;
export function isGarmentFieldLocked(
  // oxlint-disable-next-line typescript/no-explicit-any
  garmentOrRow: Record<string, any> | null | undefined,
  fieldName: string
): boolean;
export function detectOfficialLockedPatchViolations(
  // oxlint-disable-next-line typescript/no-explicit-any
  existingRow?: Record<string, any> | null,
  // oxlint-disable-next-line typescript/no-explicit-any
  patchBody?: Record<string, any> | null
): string[];
