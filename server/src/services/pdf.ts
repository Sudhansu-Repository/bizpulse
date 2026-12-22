/**
 * Minimal, dependency-free PDF writer: renders plain-text lines into a single
 * A4 page using the standard Helvetica font. Enough for scheduled report
 * delivery in development; swap for a real renderer in production if needed.
 */
export function renderPdf(lines: string[], title = 'BizPulse report'): Buffer {
  const esc = (s: string) =>
    s
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      // WinAnsi-safe: drop non-ASCII
      // eslint-disable-next-line no-control-regex
      .replace(/[^\x20-\x7E]/g, '');

  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 50;
  const lineHeight = 16;
  const maxLines = Math.floor((pageHeight - 2 * margin) / lineHeight);

  const wrapped: string[] = [];
  for (const raw of lines) {
    const text = esc(raw);
    if (text.length <= 90) wrapped.push(text);
    else {
      let rest = text;
      while (rest.length > 90) {
        wrapped.push(rest.slice(0, 90));
        rest = rest.slice(90);
      }
      if (rest) wrapped.push(rest);
    }
  }
  const body = wrapped.slice(0, maxLines);

  let stream = 'BT\n/F1 18 TF\n';
  stream += `1 0 0 1 ${margin} ${pageHeight - margin - 18} Tm\n`;
  stream += `(${esc(title)}) Tj\n`;
  stream += '/F1 11 TF\n';
  let y = pageHeight - margin - 50;
  for (const line of body) {
    stream += `1 0 0 1 ${margin} ${y} Tm\n(${line}) Tj\n`;
    y -= lineHeight;
  }
  stream += 'ET\n';

  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      `/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return Buffer.from(pdf, 'binary');
}