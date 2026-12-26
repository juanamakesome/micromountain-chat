"use client";

export function BrandMark({
  subtitle = "CHAT CONSOLE",
  compact = false,
}: {
  subtitle?: string;
  compact?: boolean;
}) {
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
