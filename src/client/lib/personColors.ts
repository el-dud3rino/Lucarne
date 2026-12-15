/**
 * Person and event colors under a theme. Each person's pastel and text color are theirs (set in
 * Settings), so themes don't replace them, but a dark theme can soften them:
 *   --person-bg-strength   how much of the pastel shows over the card color (100% = as chosen)
 *   --person-ink-strength  how much of the text color shows, the rest white (100% = as chosen)
 * In Classic both are 100%, so these return exactly the chosen colors.
 */
export function personBg(color: string): string {
  return `color-mix(in oklab, ${color} var(--person-bg-strength, 100%), var(--color-surface))`;
}

export function personInk(color: string): string {
  return `color-mix(in oklab, ${color} var(--person-ink-strength, 100%), white)`;
}
