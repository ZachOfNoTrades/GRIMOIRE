// A Debug Record is one thing that happened in a page of an account marked for debug recording
export interface DebugRecord {
  at: number; // Browser's time, in milliseconds since 1970
  kind: string; // For example, `view` = a page was opened
  [field: string]: unknown;
}

// A Debug Record Page is the records of one page load that wait to be sent
export interface DebugRecordPage {
  page: string; // Random id of the page load
  records: DebugRecord[];
}
