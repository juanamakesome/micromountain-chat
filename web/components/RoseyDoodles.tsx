"use client";

function DivineOrbSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      {/* Radiant sketch halo */}
      <path
        d="M32 3v5M32 56v5M3 32h5M56 32h5M11.5 11.5l3.5 3.5M49 49l3.5 3.5M52.5 11.5L49 15M15 49l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.65"
      />
      {/* Medallion rim */}
      <circle cx="32" cy="32" r="20" stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.07" />
      <circle cx="32" cy="32" r="16.5" stroke="currentColor" strokeWidth="1" strokeDasharray="2.5 2.5" opacity="0.65" />
      {/* Twin faces (serene upper & inverted lower) */}
      <path
        d="M22 25c2.5-3.5 6-5 10-5s7.5 1.5 10 5M26 26.5c1.2-.8 2.4-.8 3.6 0M34.4 26.5c1.2-.8 2.4-.8 3.6 0M32 25v4.5M28.5 31.5c2 1.2 5 1.2 7 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M22 39c2.5 3.5 6 5 10 5s7.5-1.5 10-5M26 37.5c1.2.8 2.4.8 3.6 0M34.4 37.5c1.2.8 2.4.8 3.6 0M32 39v-4.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.78"
      />
    </svg>
  );
}

function ChaosOrbSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      {/* Ornate spiky crown / orb silhouette */}
      <path
        d="M32 10l4 5 7-3-1 7 7 2-4 6 5 5-5 5 3 7-7 1-3 7-6-4-6 4-3-7-7-1 3-7-5-5 5-5-4-6 7-2-1-7 7 3z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <circle cx="32" cy="33" r="14.5" stroke="currentColor" strokeWidth="1.65" />
      {/* Three sculpted faces hint (center + twin profiles) */}
      <path
        d="M27.5 29.5c1-.9 2.3-.9 3.2 0M33.3 29.5c1-.9 2.3-.9 3.2 0M32 30.5v5M28.5 39c2.2-1.8 4.8-1.8 7 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Left & right side-profile brow curves */}
      <path
        d="M21.5 27c2 2.2 2 8.5 0 11M42.5 27c-2 2.2-2 8.5 0 11M22 32.5h2M40 32.5h2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        opacity="0.75"
      />
    </svg>
  );
}

function MirrorOfKalandraSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      {/* Winged ornate filigree frame */}
      <path
        d="M17 24c-5-2-9-6-9-11 5 1 9 3.5 12 7M47 24c5-2 9-6 9-11-5 1-9 3.5-12 7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16 31c-4.5.5-8-1.5-10-5 4 0 7.5 1 10 2.5M48 31c4.5.5 8-1.5 10-5-4 0-7.5 1-10 2.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.75"
      />
      {/* Oval mirror frame */}
      <ellipse
        cx="32"
        cy="26"
        rx="13"
        ry="16.5"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <ellipse
        cx="32"
        cy="26"
        rx="9.5"
        ry="13"
        stroke="currentColor"
        strokeWidth="1.2"
        opacity="0.8"
      />
      {/* Pearlescent glass reflection */}
      <path
        d="M26.5 20.5l4-4M25.5 27.5l9-9M30.5 31.5l5-5"
        stroke="#2a8a6e"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.75"
      />
      {/* Ornate handle */}
      <path
        d="M28.5 42.5h7l-1.5 15.5c-.2 1.8-3.8 1.8-4 0l-1.5-15.5z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        fill="currentColor"
        fillOpacity="0.08"
      />
      <circle cx="32" cy="54" r="2" stroke="currentColor" strokeWidth="1.2" />
      {/* Crown crest */}
      <path d="M29 9.5L32 5l3 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ExaltedOrbSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      {/* Golden sculpted orb */}
      <circle cx="32" cy="32" r="19" stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.07" />
      {/* Crown / crest ridges */}
      <path
        d="M21 17c3-4 7-6 11-6s8 2 11 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Expressive weeping golden face */}
      <path
        d="M23.5 27c2-1.8 4.2-1.8 6 0M34.5 27c1.8-1.8 4-1.8 6 0"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Tear drops */}
      <path
        d="M25.5 30.5v4.5M38.5 30.5v4.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeDasharray="1.5 2.5"
      />
      {/* Nose & solemn mouth */}
      <path
        d="M32 25.5v9M27.5 39.5c2.5-1.5 6.5-1.5 9 0M28 43.5c2.2 1.2 5.8 1.2 8 0"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      {/* Side filigree swirls */}
      <path
        d="M15.5 28c1.8 2 1.8 6 0 8M48.5 28c-1.8 2-1.8 6 0 8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
}

function VaalOrbSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      <circle cx="32" cy="32" r="18" stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.08" />
      {/* Corrupted crack veins */}
      <path
        d="M20 19l5 5-2 4M44 19l-5 5 2 4M22 45l4-5M42 45l-4-5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.65"
      />
      {/* Mischievous carved mask */}
      <path
        d="M24.5 29l4 2.5-4 1.5M39.5 29l-4 2.5 4 1.5M26.5 38.5c3 2.5 8 2.5 11 0M29 39.5v2M32 40v2.2M35 39.5v2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AlchemyOrbSvg() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="h-full w-full" aria-hidden="true">
      <circle cx="32" cy="32" r="18" stroke="currentColor" strokeWidth="1.75" fill="currentColor" fillOpacity="0.06" />
      <circle cx="32" cy="32" r="12.5" stroke="currentColor" strokeWidth="1.15" strokeDasharray="3 2.5" opacity="0.7" />
      {/* Alchemical triangle + crescent & sun */}
      <polygon
        points="32,19 42.5,38 21.5,38"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="32" r="3.2" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M32 10v4M32 50v4M10 32h4M50 32h4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        opacity="0.65"
      />
    </svg>
  );
}

const DOODLES = [
  {
    id: "divine",
    label: "Divine Orb — lucky drop",
    Component: DivineOrbSvg,
    className:
      "left-2 top-4 h-12 w-12 -rotate-6 text-[#b88233] sm:left-8 sm:top-6 sm:h-14 sm:w-14",
    delay: "0s",
  },
  {
    id: "mirror",
    label: "Mirror of Kalandra (don't vendor it)",
    Component: MirrorOfKalandraSvg,
    className:
      "right-2 top-3 h-13 w-13 rotate-6 text-[#b88233] sm:right-8 sm:top-5 sm:h-15 sm:w-15",
    delay: "1.4s",
  },
  {
    id: "chaos",
    label: "Chaos Orb — reroll the vibe",
    Component: ChaosOrbSvg,
    className:
      "left-0 top-1/2 -translate-y-1/2 h-11 w-11 rotate-8 text-[#9e5366] sm:left-2 sm:h-13 sm:w-13",
    delay: "0.8s",
  },
  {
    id: "exalted",
    label: "Exalted Orb — slam it",
    Component: ExaltedOrbSvg,
    className:
      "right-0 top-1/2 -translate-y-1/2 h-11 w-11 -rotate-8 text-[#c08835] sm:right-2 sm:h-13 sm:w-13",
    delay: "2.1s",
  },
  {
    id: "vaal",
    label: "Vaal Orb — no regrets",
    Component: VaalOrbSvg,
    className:
      "hidden sm:block left-12 bottom-6 h-11 w-11 -rotate-12 text-[#b8566b]",
    delay: "1.9s",
  },
  {
    id: "alchemy",
    label: "Orb of Alchemy — upgrade to rare",
    Component: AlchemyOrbSvg,
    className:
      "hidden sm:block right-12 bottom-6 h-11 w-11 rotate-12 text-[#2a8a6e]",
    delay: "0.4s",
  },
] as const;

export function RoseyHeroDoodles() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {DOODLES.map(({ id, label, Component, className, delay }) => (
        <div
          key={id}
          title={label}
          style={{ animationDelay: delay }}
          className={`rosey-doodle-float pointer-events-auto absolute cursor-default opacity-45 transition-all duration-300 hover:scale-110 hover:opacity-95 ${className}`}
        >
          <Component />
        </div>
      ))}
    </div>
  );
}
