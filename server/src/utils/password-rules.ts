// The rules for a new password. The web app imports this file too, for its checklist, so keep it free of imports.
// They apply when a password is set (sign-up and reset), never at sign-in, so older passwords keep working.

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Words a guesser tries first. Numbers and symbols around one of them don't make it a good password. */
const COMMON_WORDS = new Set([
  "password", "passw0rd", "p@ssword", "p@ssw0rd", "qwerty", "qwertyuiop", "qwertyui", "asdfghjkl", "letmein",
  "welcome", "iloveyou", "admin", "administrator", "football", "baseball", "sunshine", "princess", "dragon",
  "monkey", "superman", "trustno", "changeme", "abc", "insurance", "vettedcoverage",
]);

function isCommon(password: string): boolean {
  const lower = password.toLowerCase();
  const word = lower.replace(/^[^a-z]+|[^a-z]+$/g, "");
  return (
    COMMON_WORDS.has(word) ||
    new Set(lower).size < 5 || // aaaaaaaaa1, 1212121212
    "01234567890123456789".includes(lower) ||
    "09876543210987654321".includes(lower)
  );
}

export const PASSWORD_RULES = [
  {
    id: "length",
    label: `At least ${PASSWORD_MIN_LENGTH} characters`,
    test: (password: string) => password.length >= PASSWORD_MIN_LENGTH,
  },
  { id: "letter", label: "A letter", test: (password: string) => /\p{L}/u.test(password) },
  { id: "number", label: "A number or symbol", test: (password: string) => /[^\p{L}\s]/u.test(password) },
  {
    id: "common",
    label: "Not a common or repetitive password",
    // Only ticked once there is enough to judge
    test: (password: string) => password.length >= PASSWORD_MIN_LENGTH && !isCommon(password),
  },
] as const;

/** What is wrong with a new password, or null if nothing is. */
export function passwordProblem(password: string): string | null {
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  const unmet = PASSWORD_RULES.filter((rule) => !rule.test(password));
  return unmet.length ? `Your password needs: ${unmet.map((rule) => rule.label.toLowerCase()).join(", ")}.` : null;
}
