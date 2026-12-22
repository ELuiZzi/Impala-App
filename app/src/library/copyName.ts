/** Nombre para la copia de una playlist: «X (copia)», o «X (copia 2)»… si ya existe. Copiar una copia sigue la cuenta. */
export function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ \(copia(?: \d+)?\)$/, '');
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${base} (copia)` : `${base} (copia ${n})`;
    if (!used.has(candidate)) return candidate;
  }
}
