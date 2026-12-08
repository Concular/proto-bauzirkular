/** Text helpers without Node imports, so that modules a client component reads can use them. */

/** Lower case, without accents, `ß` as `ss`, punctuation as spaces: `Dämmung, 120 mm` → `dammung 120 mm`. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
