/**
 * Soft "Merry Christmas" watermark in the corner of the screen.
 *
 * - Only shows in the festive season (1 Dec - 2 Jan), then disappears by itself.
 * - Never blocks clicks or text selection, and is left out of printouts.
 * - Colours follow the light/dark theme (see .xmas-mark in index.css).
 * - Plain SVG + system fonts only (the app's CSP allows no outside fonts).
 */
export function isFestiveSeason(d: Date = new Date()): boolean {
  const month = d.getMonth(); // 0 = January
  return month === 11 || (month === 0 && d.getDate() <= 2);
}

export function ChristmasMark() {
  if (!isFestiveSeason()) return null;
  return (
    <div className="xmas-mark no-print pointer-events-none fixed z-20 select-none" aria-hidden="true">
      <svg viewBox="0 0 260 92" className="xmas-in block h-auto w-full" fill="none">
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
        </defs>

        {/* top flourish with a twinkling star */}
        <g stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.7">
          <path d="M54 16H116" />
          <path d="M144 16H206" />
        </g>
        <path className="xmas-twinkle" d="M130 8.5 132 14 137.5 16 132 18 130 23.5 128 18 122.5 16 128 14Z" fill="currentColor" />

        {/* snowflakes either side of the greeting */}
        <use href="#xm-flake" transform="translate(20 50) scale(1.05)" />
        <use href="#xm-flake" transform="translate(240 50) scale(1.05)" />
        <use href="#xm-flake" transform="translate(9 22) scale(0.5)" opacity="0.8" />
        <use href="#xm-flake" transform="translate(251 78) scale(0.5)" opacity="0.8" />
        <circle cx="38" cy="30" r="1.3" fill="currentColor" opacity="0.7" />
        <circle cx="224" cy="68" r="1.3" fill="currentColor" opacity="0.7" />
        <circle cx="228" cy="24" r="1" fill="currentColor" opacity="0.6" />
        <circle cx="30" cy="76" r="1" fill="currentColor" opacity="0.6" />

        {/* the greeting */}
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

        {/* holly sprig */}
        <g transform="translate(130 76)">
          <path transform="rotate(26)" d="M0 0C6-6.5 16-6.5 23 0 16 6.5 6 6.5 0 0Z" fill="var(--xmas-green)" />
          <path transform="rotate(154)" d="M0 0C6-6.5 16-6.5 23 0 16 6.5 6 6.5 0 0Z" fill="var(--xmas-green)" />
          <circle cx="-2.8" cy="-1.2" r="2.7" fill="var(--xmas-berry)" />
          <circle cx="2.8" cy="-1.2" r="2.7" fill="var(--xmas-berry)" />
          <circle cx="0" cy="3" r="2.7" fill="var(--xmas-berry)" />
        </g>
      </svg>
    </div>
  );
}
