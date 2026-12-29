// A Debug Record is one thing that happened in a page of an account marked for debug recording
export interface DebugRecord {
  at: number; // Browser's time, in milliseconds since 1970
  kind: string; // For example, `view` = a page was opened
  [field: string]: unknown;
}
