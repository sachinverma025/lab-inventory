import { Snowfall } from "./Snowfall";

/**
 * Festive overlay for every screen (login, dashboard, all pages):
 *  - a soft diagonal "Merry Christmas" watermark repeated over the whole screen
 *  - Santa's sleigh that flies across the top now and then
 *  - gentle snowfall on top
 *
 * Only shows from 1 Dec to 26 Dec, then disappears by itself.
 * It never blocks clicks or text selection and is left out of printouts.
 * Colours follow the light/dark theme (.xmas-wm in index.css).
 * Plain SVG + canvas + system fonts only (the app's CSP allows no outside fonts).
 */
export function isFestiveSeason(d: Date = new Date()): boolean {
  return d.getMonth() === 11 && d.getDate() <= 26; // December 1-26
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

/** Santa in his sleigh with one reindeer: a little flourish that glides across the screen now and then. */
function Sleigh() {
  return (
    <div className="xmas-sleigh">
      <div className="xmas-bob">
        <svg viewBox="0 0 220 90" className="block h-auto w-full" fill="none">
          {/* reindeer */}
          <g strokeLinecap="round">
            <path d="M30 54 24 72M37 55 38 74M47 55 54 72M52 52 62 67" stroke="#6b4226" strokeWidth="3" />
            <path d="M22 44 14 40" stroke="#6b4226" strokeWidth="3" />
            <path d="M66 29 64 19M64 23 59 20M69 29 72 19M72 23 77 21" stroke="#6b4226" strokeWidth="1.8" />
          </g>
          <ellipse cx="40" cy="48" rx="19" ry="9" fill="#8a5a3c" />
          <path d="M52 46 62 33 72 36 69 43 60 52Z" fill="#8a5a3c" />
          <circle cx="68" cy="34" r="5.5" fill="#8a5a3c" />
          <circle cx="73" cy="35" r="2.2" fill="#e5383b" />
          <circle cx="67" cy="32" r="1" fill="#2b1a10" />
          {/* reins */}
          <path d="M56 49Q90 60 120 58" stroke="#5b4a3a" strokeWidth="1.2" strokeLinecap="round" />
          {/* sleigh */}
          <path d="M112 71H192Q206 71 206 58" stroke="#c9a24d" strokeWidth="3" strokeLinecap="round" />
          <path d="M130 66V71M182 66V71" stroke="#c9a24d" strokeWidth="2.4" strokeLinecap="round" />
          <ellipse cx="190" cy="50" rx="13" ry="11" fill="#7a4b2a" />
          <path d="M184 40Q190 36 196 40" stroke="#c9a24d" strokeWidth="2" strokeLinecap="round" />
          <path d="M118 55H198Q200 67 187 67H125Q116 67 118 55Z" fill="#b22234" />
          <path d="M120 60H196" stroke="#c9a24d" strokeWidth="1.6" strokeLinecap="round" />
          {/* Santa */}
          <path d="M140 56Q142 37 160 37Q177 39 177 56Z" fill="#d62839" />
          <circle cx="160" cy="31" r="8" fill="#f2c6a0" />
          <path d="M152 32Q160 50 168 32Q160 37 152 32Z" fill="#fff" />
          <path d="M151 27Q160 8 173 22L169 27Q160 22 151 27Z" fill="#d62839" />
          <rect x="151" y="25" width="18" height="4.5" rx="2.2" fill="#fff" />
          <circle cx="173" cy="22" r="3.2" fill="#fff" />
          <circle cx="157" cy="30" r="0.9" fill="#2b1a10" />
          <circle cx="163" cy="30" r="0.9" fill="#2b1a10" />
          {/* sparkle trail */}
          <g fill="#f6d365">
            <circle cx="6" cy="62" r="1.6" />
            <circle cx="14" cy="76" r="1.2" />
            <circle cx="2" cy="80" r="1" />
          </g>
        </svg>
      </div>
    </div>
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
      <Sleigh />
      <Snowfall />
    </div>
  );
}
