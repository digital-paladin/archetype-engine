/** Civil date in America/Chicago, YYYY-MM-DD. Meal weeks use this clock. */
export function chicagoCivilDate(instant: Date = new Date()): string {
  return instant.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}
