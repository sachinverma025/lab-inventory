import { useEffect, useRef } from "react";

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; star: boolean; rot: number; vr: number; a: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Gentle snowfall on a transparent canvas. Cheap on purpose: a few dozen
 * shapes, pauses while the tab is hidden, stays still if the device asks for
 * reduced motion, and the pixel ratio is capped so phones don't overwork.
 */
export function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return;

    let w = 0;
    let h = 0;
    let raf = 0;
    let last = 0;
    let flakes: Flake[] = [];

    const spawn = (anywhere: boolean): Flake => {
      const size = Math.random(); // bigger = nearer = faster and more see-through
      const star = size > 0.88;
      const r = star ? rand(3.5, 6) : 0.9 + size * 2.6;
      return {
        x: rand(0, w),
        y: anywhere ? rand(0, h) : rand(-20, -4),
        r,
        vy: 18 + size * 42,
        sway: rand(0.4, 1.1),
        phase: rand(0, Math.PI * 2),
        star,
        rot: rand(0, Math.PI),
        vr: rand(-0.6, 0.6),
        a: star ? rand(0.55, 0.85) : 0.35 + size * 0.5,
      };
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nw = window.innerWidth;
      // Phone address bars change innerHeight while scrolling: only grow, so the canvas isn't rebuilt each time.
      const nh = nw !== w ? window.innerHeight : Math.max(h, window.innerHeight);
      if (nw !== w || nh !== h) {
        w = nw;
        h = nh;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const want = Math.round(Math.min(110, Math.max(30, (w * h) / 16000)));
      while (flakes.length < want) flakes.push(spawn(true));
      if (flakes.length > want) flakes = flakes.slice(0, want);
    };

    const frame = (now: number) => {
      const dt = Math.min((now - (last || now)) / 1000, 0.05);
      last = now;
      const t = now / 1000;
      const rgb = document.documentElement.classList.contains("dark") ? "255,255,255" : "88,120,170";
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += Math.sin(f.phase + t * f.sway) * 14 * dt;
        f.rot += f.vr * dt;
        if (f.y > h + 12) Object.assign(f, spawn(false));
        if (f.x < -12) f.x = w + 12;
        else if (f.x > w + 12) f.x = -12;
        ctx.fillStyle = `rgba(${rgb},${f.a})`;
        ctx.strokeStyle = ctx.fillStyle;
        if (f.star) {
          ctx.lineWidth = 1;
          ctx.lineCap = "round";
          ctx.beginPath();
          for (let i = 0; i < 3; i++) {
            const a = f.rot + (i * Math.PI) / 3;
            const dx = Math.cos(a) * f.r;
            const dy = Math.sin(a) * f.r;
            ctx.moveTo(f.x - dx, f.y - dy);
            ctx.lineTo(f.x + dx, f.y + dy);
          }
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      cancelAnimationFrame(raf);
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, w, h);
    };
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(raf) : start());
    const onMotionPref = () => (reduce.matches ? stop() : start());

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    reduce.addEventListener("change", onMotionPref);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      reduce.removeEventListener("change", onMotionPref);
    };
  }, []);

  return <canvas ref={ref} className="absolute left-0 top-0 block" />;
}
