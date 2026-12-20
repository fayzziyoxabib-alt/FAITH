/** Students typed, pasted from a spreadsheet, or exported from Moodle, as rows the API takes. */
export type StudentRow = { name: string; studentNumber?: string; group?: string; department?: string; email?: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** One line of CSV: commas, semicolons or tabs, with quoted cells. */
export function cells(line: string, separator: string): string[] {
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) { out.push(cell.trim()); cell = ''; } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

/**
 * With a header naming firstname and lastname it is a Moodle user export (Site administration >
 * Users > Bulk user actions > Download): its columns are read by name, whatever their order.
 * Otherwise each line is: name; student number; group; department; email.
 */
export function parseStudents(text: string): StudentRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const first = lines[0];
  if (!first) return [];
  const separator = ['\t', ';', ','].find((s) => cells(first, s).length > 1) ?? ';';
  const head = cells(first, separator).map((h) => h.toLowerCase());
  if (head.includes('firstname') && head.includes('lastname')) {
    return lines.slice(1).flatMap((line) => {
      const row = cells(line, separator);
      const get = (...names: string[]) => names.map((n) => row[head.indexOf(n)]).find(Boolean) || undefined;
      const name = [get('firstname'), get('lastname')].filter(Boolean).join(' ');
      const email = get('email');
      return name.length < 2 ? [] : [{ name, studentNumber: get('idnumber'), group: get('cohort1', 'group1'), department: get('department', 'institution'), email: email && EMAIL.test(email) ? email : undefined }];
    });
  }
  return lines.map((line) => {
    const parts = line.split(/\t|;|,/).map((p) => p.trim());
    const email = parts.find((p) => EMAIL.test(p));
    const rest = parts.filter((p) => p !== email);
    return { name: rest[0] ?? '', studentNumber: rest[1] || undefined, group: rest[2] || undefined, department: rest[3] || undefined, email };
  }).filter((r) => r.name.length >= 2);
}
