import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** Drawn locally as SVG: the address being encoded never goes to a third-party QR service. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0e2f2c", light: "#0000" } })
      .then((s) => live && setSvg(s)).catch(() => live && setSvg(""));
    return () => { live = false; };
  }, [value]);
  return <div role="img" aria-label={label} className="aspect-square w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}
