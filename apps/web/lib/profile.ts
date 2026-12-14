import { z } from 'zod';

// Keep this pattern in sync with the profiles.display_name check constraint.
export const DISPLAY_NAME_PATTERN = /^[A-Za-z0-9_]{3,15}$/;

/** True iff `name` satisfies the display-name constraint. */
export function isValidDisplayName(name: string): boolean {
  return DISPLAY_NAME_PATTERN.test(name);
}

/** Zod schema for a display name — the constraint-satisfying handle. */
export const displayNameSchema = z.string().refine(isValidDisplayName, {
  message: '3–15 characters: letters, digits, and underscores.',
});
