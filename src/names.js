// Conservative review signal, not identity verification.
// Trims, lowercases, collapses inner whitespace and removes punctuation.
export function normalizeName(name) {
  if (typeof name !== 'string') return '';
  return name.normalize('NFKC').toLowerCase().replace(/[.,'`-]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

export function namesMatch(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  return x !== '' && x === y;
}
