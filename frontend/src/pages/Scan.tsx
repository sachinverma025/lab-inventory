import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, CameraOff, Search } from "lucide-react";
import { Button, Card, ErrorBox, Input, PageHeader } from "../components/ui";

/**
 * Scan a label's QR code (or type a code) to jump to an item.
 *
 * Why BarcodeDetector and no library: Chrome on Android (the phone most lab staff carry) has a built-in,
 * fast detector, so we ship zero extra JavaScript. Where it isn't available (iPhone Safari, Firefox), the
 * phone's own camera app reads our QR codes anyway, because each label holds a normal link to the item page.
 */

// BarcodeDetector isn't in TypeScript's DOM types yet, so describe the little we use.
interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector } }

/** Labels hold a URL like https://lab.example.com/items/CON-SMA-001. Pull the code out, or accept a bare code. */
export function codeFromScan(raw: string): string {
  const text = raw.trim();
  const m = text.match(/\/items\/([^/?#]+)/);
  return decodeURIComponent(m ? m[1] : text).toUpperCase();
}

export function ScanPage() {
  const nav = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [code, setCode] = useState("");
  const supported = typeof window !== "undefined" && !!window.BarcodeDetector;

  useEffect(() => {
    if (!running || !window.BarcodeDetector) return;
    let stream: MediaStream | null = null;
    let stop = false;
    const detector = new window.BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        // Check a few frames a second: plenty for a person holding a label up, light on the battery.
        while (!stop) {
          const found = await detector.detect(video.current).catch(() => []);
          if (found.length) {
            if (navigator.vibrate) navigator.vibrate(60);
            nav(`/items/${encodeURIComponent(codeFromScan(found[0].rawValue))}`);
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch (e) {
        setError(new Error(e instanceof DOMException && e.name === "NotAllowedError" ? "Camera permission was denied. Allow it in your browser settings, or type the code below." : "Couldn't start the camera on this device."));
        setRunning(false);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [running, nav]);

  const go = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim()) nav(`/items/${encodeURIComponent(codeFromScan(code))}`);
  };

  return (
    <>
      <PageHeader title="Scan" subtitle="Point the camera at a label, or type the item code" />
      <div className="mx-auto max-w-md space-y-4">
        <Card>
          {supported ? (
            <>
              <div className="relative aspect-square overflow-hidden rounded-lg bg-slate-900">
                <video ref={video} playsInline muted className={running ? "h-full w-full object-cover" : "hidden"} />
                {running && <div className="pointer-events-none absolute inset-10 rounded-xl border-2 border-white/80" />}
                {!running && <div className="flex h-full items-center justify-center text-sm text-slate-400">Camera is off</div>}
              </div>
              <Button className="mt-3 w-full" variant={running ? "secondary" : "primary"} icon={running ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />} onClick={() => (setError(null), setRunning(!running))}>
                {running ? "Stop camera" : "Start camera"}
              </Button>
            </>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">This browser can't scan inside the app. Open your phone's camera and point it at the label: the QR is a link that opens the item here.</p>
          )}
          <div className="mt-3"><ErrorBox error={error} /></div>
        </Card>
        <Card title="Type a code">
          <form onSubmit={go} className="flex gap-2">
            <Input autoFocus={!supported} autoCapitalize="characters" placeholder="CON-SMA-001" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} />
            <Button type="submit" variant="primary" icon={<Search className="h-4 w-4" />}>Open</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
