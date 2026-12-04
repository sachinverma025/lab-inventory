import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, CameraOff, Search } from "lucide-react";
import { Button, Card, ErrorBox, Input } from "../components/ui";

interface Detector {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (o: { formats: string[] }) => Detector;
  }
}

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
        setError(
          new Error(
            e instanceof DOMException && e.name === "NotAllowedError"
              ? "Camera permission was denied. Allow it in your browser settings, or type the code below."
              : "Couldn't start the camera on this device.",
          ),
        );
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
    <div className="mx-auto max-w-md space-y-4">
      <Card title="Camera QR / Barcode Scanner">
        {supported ? (
          <>
            <div className="relative aspect-square overflow-hidden rounded-[8px] border border-[var(--border)] bg-[#0f172a]">
              <video ref={video} playsInline muted className={running ? "h-full w-full object-cover" : "hidden"} />
              {running && <div className="pointer-events-none absolute inset-10 rounded-xl border-2 border-white/80" />}
              {!running && <div className="flex h-full items-center justify-center text-[13px] text-[#94a3b8]">Camera is off</div>}
            </div>
            <Button
              className="mt-3 w-full"
              variant={running ? "outline" : "primary"}
              icon={running ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
              onClick={() => (setError(null), setRunning(!running))}
            >
              {running ? "Stop Camera" : "Start Camera"}
            </Button>
          </>
        ) : (
          <p className="text-[13px] text-[var(--muted)]">
            This browser doesn&apos;t support in-app BarcodeDetector. Use your phone&apos;s camera app on any bin label QR code—it opens the item page directly.
          </p>
        )}
        <div className="mt-3"><ErrorBox error={error} /></div>
      </Card>

      <Card title="Type Item Code">
        <form onSubmit={go} className="flex gap-2">
          <Input
            autoFocus={!supported}
            autoCapitalize="characters"
            placeholder="CON-SMA-001"
            className="font-mono uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button type="submit" variant="primary" icon={<Search className="h-3.5 w-3.5" />}>
            Open
          </Button>
        </form>
      </Card>
    </div>
  );
}
