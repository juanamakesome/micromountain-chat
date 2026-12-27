"use client";

import { useTheme } from "./ThemeProvider";

function EdnaBadge({ compact }: { compact: boolean }) {
  return (
    <div
      className={`shrink-0 overflow-hidden rounded-xl border border-[#e3c6ce] bg-[#faf4e4] shadow-[0_3px_10px_rgba(184,86,107,0.14)] ${
        compact ? "h-9 w-9" : "h-11 w-11"
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/edna-icon.webp"
        alt="Edna"
        className="h-full w-full object-cover"
      />
    </div>
  );
}

function mapRoseySubtitle(subtitle: string): string {
  const upper = subtitle.trim().toUpperCase();
  if (upper === "CHAT CONSOLE" || upper === "CHAT V2") return "Cozy Nook";
  if (upper === "SYSTEM SETTINGS") return "Preferences";
  return subtitle;
}

export function BrandMark({
  subtitle = "CHAT CONSOLE",
  compact = false,
}: {
  subtitle?: string;
  compact?: boolean;
}) {
  const { isRosey } = useTheme();

  if (isRosey) {
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <EdnaBadge compact={compact} />
        <div className="min-w-0 leading-tight">
          <div
            className={`truncate font-display font-semibold tracking-tight text-alpine ${
              compact ? "text-base" : "text-lg"
            }`}
          >
            Rosie
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-muted">
            <span className="mm-led" />
            <span className="truncate">{mapRoseySubtitle(subtitle)}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        className={`flex shrink-0 items-center justify-center rounded-lg border border-[#223528] bg-[#0a130d] ${
          compact ? "h-8 w-8 p-1" : "h-10 w-10 p-1.5"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/LOGO.svg"
          alt="MicroMountain"
          className="h-full w-full object-contain drop-shadow-[0_0_6px_rgba(108,232,43,0.35)]"
        />
      </div>
      <div className="min-w-0 leading-tight">
        <div
          className={`truncate font-display tracking-wider text-alpine ${
            compact ? "text-[11px]" : "text-xs"
          }`}
        >
          MICROMOUNTAIN
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
          <span className="mm-led" />
          <span className="truncate">{subtitle}</span>
        </div>
      </div>
    </div>
  );
}
