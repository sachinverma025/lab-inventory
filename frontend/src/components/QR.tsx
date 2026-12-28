import { useEffect, useState, type CSSProperties } from "react";
import QRCode from "qrcode";

/**
 * QR code drawn in the browser (no external service sees your item codes).
 * The code encodes a link to the item page, so scanning it with any phone
 * camera opens that item in the app.
 */
export function itemUrl(code: string) {
  return `${window.location.origin}/items/${encodeURIComponent(code)}`;
}

export function QR({ text, size = 128, className, style }: { text: string; size?: number; className?: string; style?: CSSProperties }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(text, { margin: 1, width: size * 2, errorCorrectionLevel: "M" }).then((s) => alive && setSrc(s));
    return () => {
      alive = false;
    };
  }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR code for ${text}`} className={className} style={style} /> : <div style={{ width: size, height: size, ...style }} />;
}
