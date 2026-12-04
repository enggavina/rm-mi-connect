/** Remove the display prefix without rewriting the characters of the project number. */
export function displayProjectNumber(value: string | null | undefined): string {
  return value?.trim() ? value.replace(/^(\s*)OS\s+(?=\S)/i, '$1') : '';
}

/** Accept the current number and the label copied from older screens. */
export function projectNumberSearch(value: string | null | undefined): string {
  return displayProjectNumber(value?.trim());
}
