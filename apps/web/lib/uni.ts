// The request only needs a registered suffix. At confirmation, Postgres
// chooses the longest match so a department can override its parent.
export function domainSuffixes(validatedEmail: string): string[] {
  const domain = validatedEmail.slice(validatedEmail.lastIndexOf('@') + 1);
  const labels = domain.split('.');
  return labels.slice(1).map((_, start) => labels.slice(start).join('.'));
}
