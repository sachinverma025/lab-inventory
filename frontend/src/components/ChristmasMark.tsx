import { Snowfall } from "./Snowfall";

/**
 * Festive overlay for every screen (login, dashboard, all pages):
 *  - a soft diagonal "Merry Christmas" watermark repeated over the whole screen
 *  - gentle snowfall on top
 *
 * Only shows in the festive season (1 Dec - 2 Jan), then disappears by itself.
 * It never blocks clicks or text selection and is left out of printouts.
 * Colours follow the light/dark theme (.xmas-wm in index.css).
 * Plain SVG + canvas + system fonts only (the app's CSP allows no outside fonts).
 */
export function isFestiveSeason(d: Date = new Date()): boolean {
  const month = d.getMonth(); // 0 = January
  return month === 11 || (month === 0 && d.getDate() <= 2);
}

/** One greeting: star flourish, "Merry Christmas", snowflakes and a holly sprig. Drawn in a 260 x 92 box. */
function Greeting({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.7">
        <path d="M54 16H116" />
        <path d="M144 16H206" />
      </g>
      <path d="M130 8.5 132 14 137.5 16 132 18 130 23.5 128 18 122.5 16 128 14Z" fill="currentColor" />
      <use href="#xm-flake" transform="translate(20 50) scale(1.05)" />
      <use href="#xm-flake" transform="translate(240 50) scale(1.05)" />
      <use href="#xm-flake" transform="translate(9 22) scale(0.5)" opacity="0.8" />
      <use href="#xm-flake" transform="translate(251 78) scale(0.5)" opacity="0.8" />
      <circle cx="38" cy="30" r="1.3" fill="currentColor" opacity="0.7" />
      <circle cx="224" cy="68" r="1.3" fill="currentColor" opacity="0.7" />
      <text
        x="130"
        y="55"
        textAnchor="middle"
        fontSize="27"
        fontStyle="italic"
        fontWeight="600"
        textLength="172"
        lengthAdjust="spacingAndGlyphs"
        fill="currentColor"
        style={{ fontFamily: "Georgia, 'Palatino Linotype', 'Book Antiqua', 'Noto Serif', serif" }}
      >
        Merry Christmas
      </text>
      <g transform="translate(130 76)">
        <path transform="rotate(26)" d="M0 0C6-6.5 16-6.5 23 0 16 6.5 6 6.5 0 0Z" fill="var(--xmas-green)" />
        <path transform="rotate(154)" d="M0 0C6-6.5 16-6.5 23 0 16 6.5 6 6.5 0 0Z" fill="var(--xmas-green)" />
        <circle cx="-2.8" cy="-1.2" r="2.7" fill="var(--xmas-berry)" />
        <circle cx="2.8" cy="-1.2" r="2.7" fill="var(--xmas-berry)" />
        <circle cx="0" cy="3" r="2.7" fill="var(--xmas-berry)" />
      </g>
    </g>
  );
}

export function ChristmasMark() {
  if (!isFestiveSeason()) return null;
  return (
    <div className="xmas-layer no-print pointer-events-none fixed inset-0 z-20 select-none overflow-hidden" aria-hidden="true">
      <svg className="xmas-wm absolute inset-0 h-full w-full" fill="none">
        <defs>
          {/* one snowflake arm; the flake is six of them */}
          <g id="xm-arm">
            <path d="M0 0V-10M-2.6-7.2 0-4.8 2.6-7.2" />
          </g>
          <g id="xm-flake" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
            {[0, 60, 120, 180, 240, 300].map((a) => (
              <use key={a} href="#xm-arm" transform={`rotate(${a})`} />
            ))}
          </g>
          {/* two greetings per tile, staggered, the whole pattern tilted */}
          <pattern id="xm-pattern" width="540" height="260" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)">
            <Greeting x={10} y={10} />
            <Greeting x={275} y={135} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#xm-pattern)" />
      </svg>
      <Snowfall />
    </div>
  );
}
