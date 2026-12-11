import qrcode from "qrcode-generator";

/** QR modules (true = dark) of `text`, error correction M, smallest version that fits. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** One SVG path of the dark modules (1 unit per module), drawn inside a 4-module quiet zone. */
export function qrPath(modules: boolean[][], quiet = 4): string {
  let d = "";
  modules.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }),
  );
  return d;
}

/**
 * Pairing link as a QR code for the phone camera (T-189). Drawn as React SVG (no HTML string), black on a
 * white quiet zone whatever the theme, so phone cameras read it.
 */
export function PairingQr({ text, label, size = 200 }: { text: string; label: string; size?: number }) {
  const modules = qrModules(text);
  const span = modules.length + 8;
  return (
    <svg className="phone-qr" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${span} ${span}`} shapeRendering="crispEdges">
      <rect width={span} height={span} fill="#fff" />
      <path d={qrPath(modules)} fill="#000" />
    </svg>
  );
}
