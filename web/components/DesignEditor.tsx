"use client";

import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Copy,
  Download,
  ImagePlus,
  Layers,
  LayoutTemplate,
  Scissors,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Type,
  WandSparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import {
  createDefaultDesignScene,
  DESIGN_PRESETS,
  DESIGN_TEMPLATES,
  exportDesignPdf,
  exportDesignPng,
  fontFamilyCss,
  parseDesignScene,
  type DesignFont,
  type DesignLayer,
  type DesignPreset,
  type DesignScene,
} from "@/lib/design";
import { useTheme } from "./ThemeProvider";

/** Compact read-only visual thumbnail of a Design Canvas scene (used in Version History). */
export function DesignPreview({ value }: { value: string }) {
  const scene = useMemo(() => parseDesignScene(value), [value]);
  const dims = DESIGN_PRESETS[scene.preset] || DESIGN_PRESETS["ig-square"];
  const bgCss = scene.background.gradient_to
    ? `linear-gradient(${scene.background.gradient_angle ?? 135}deg, ${scene.background.color}, ${scene.background.gradient_to})`
    : scene.background.color;

  return (
    <div
      style={{
        aspectRatio: `${dims.width} / ${dims.height}`,
        background: bgCss,
        maxHeight: "100%",
        maxWidth: "100%",
        width: dims.width >= dims.height ? "100%" : "auto",
        height: dims.height > dims.width ? "100%" : "auto",
        containerType: "inline-size",
      }}
      className="relative overflow-hidden rounded-xl border border-cab-edge shadow-lg select-none"
    >
      {scene.background.image_id && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/files/${scene.background.image_id}`}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
          {(scene.background.overlay_opacity ?? 0.25) > 0 && (
            <div
              style={{ opacity: scene.background.overlay_opacity ?? 0.25 }}
              className="pointer-events-none absolute inset-0 bg-black"
            />
          )}
        </>
      )}
      {scene.layers.map((layer) => (
        <div
          key={layer.id}
          style={{
            left: `${layer.x}%`,
            top: `${layer.y}%`,
            width: `${layer.w}%`,
            height: `${layer.h}%`,
            opacity: layer.opacity ?? 1,
            filter: layer.shadow ? "drop-shadow(0 6px 14px rgba(0,0,0,0.4))" : undefined,
          }}
          className="pointer-events-none absolute"
        >
          {layer.type === "shape" && (
            <div
              style={{
                backgroundColor: layer.bg_color || "#1b362b",
                borderRadius: `${Math.min(layer.radius ?? 24, 999)}px`,
              }}
              className="h-full w-full"
            />
          )}
          {layer.type === "badge" && (
            <div
              style={{
                backgroundColor: layer.bg_color || "#e4c265",
                color: layer.color || "#10211a",
                borderRadius: `${Math.min(layer.radius ?? 999, 999)}px`,
                fontFamily: fontFamilyCss(layer.font),
                fontWeight: layer.bold !== false ? 700 : 500,
                fontSize: `${(((layer.font_size ?? 28) * (Math.min(dims.width, dims.height) / 1080)) / dims.width) * 100}cqw`,
              }}
              className="flex h-full w-full items-center justify-center px-2 text-center leading-tight"
            >
              <span className="truncate">{layer.text}</span>
            </div>
          )}
          {layer.type === "text" && (
            <div
              style={{
                color: layer.color || "#ffffff",
                fontFamily: fontFamilyCss(layer.font),
                fontWeight: layer.bold !== false ? 700 : 400,
                textAlign: layer.align || "center",
                fontSize: `${(((layer.font_size ?? 48) * (Math.min(dims.width, dims.height) / 1080)) / dims.width) * 100}cqw`,
              }}
              className="flex h-full w-full items-center whitespace-pre-wrap leading-tight"
            >
              <span className="w-full">{layer.text}</span>
            </div>
          )}
          {layer.type === "image" && layer.image_id && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/files/${layer.image_id}`}
              alt=""
              style={{ borderRadius: `${layer.radius ?? 0}px` }}
              className={`h-full w-full ${
                layer.fit === "cover" ? "object-cover" : "object-contain"
              }`}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function DesignEditor({
  title,
  value,
  readOnly = false,
  imageGenEnabled = false,
  onChange,
}: {
  title: string;
  value: string;
  readOnly?: boolean;
  imageGenEnabled?: boolean;
  onChange: (nextJson: string) => void;
}) {
  const { isRosey } = useTheme();
  const scene = useMemo(() => parseDesignScene(value), [value]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [aiGenOpen, setAiGenOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiTarget, setAiTarget] = useState<"layer" | "background">("background");
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [snapX, setSnapX] = useState(false);
  const [snapY, setSnapY] = useState(false);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const bgPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const selectedLayer = useMemo(
    () => scene.layers.find((l) => l.id === selectedId) || null,
    [scene.layers, selectedId]
  );

  const commit = useCallback(
    (next: DesignScene) => {
      if (readOnly) return;
      onChange(JSON.stringify(next, null, 2));
    },
    [onChange, readOnly]
  );

  const updateLayer = useCallback(
    (id: string, patch: Partial<DesignLayer>) => {
      commit({
        ...scene,
        layers: scene.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      });
    },
    [commit, scene]
  );

  const updateBackground = useCallback(
    (patch: Partial<DesignScene["background"]>) => {
      commit({
        ...scene,
        background: { ...scene.background, ...patch },
      });
    },
    [commit, scene]
  );

  const setPreset = (preset: DesignPreset) => {
    const dims = DESIGN_PRESETS[preset];
    commit({ ...scene, preset, width: dims.width, height: dims.height });
  };

  const addLayer = (layer: DesignLayer) => {
    commit({ ...scene, layers: [...scene.layers, layer] });
    setSelectedId(layer.id);
  };

  const deleteLayer = (id: string) => {
    commit({ ...scene, layers: scene.layers.filter((l) => l.id !== id) });
    if (selectedId === id) setSelectedId(null);
  };

  const duplicateLayer = (layer: DesignLayer) => {
    const copy: DesignLayer = {
      ...layer,
      id: `layer-${Date.now().toString(36)}`,
      x: Math.min(85, layer.x + 4),
      y: Math.min(85, layer.y + 4),
    };
    addLayer(copy);
  };

  const moveLayerOrder = (id: string, dir: "up" | "down") => {
    const idx = scene.layers.findIndex((l) => l.id === id);
    if (idx === -1) return;
    const target = dir === "up" ? idx + 1 : idx - 1;
    if (target < 0 || target >= scene.layers.length) return;
    const next = [...scene.layers];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    commit({ ...scene, layers: next });
  };

  // Keyboard nudge & Delete for selected layer
  useEffect(() => {
    if (!selectedId || readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const layer = scene.layers.find((l) => l.id === selectedId);
      if (!layer) return;
      const step = e.shiftKey ? 3 : 0.8;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        updateLayer(layer.id, { x: Math.max(-10, Number((layer.x - step).toFixed(2))) });
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        updateLayer(layer.id, { x: Math.min(95, Number((layer.x + step).toFixed(2))) });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        updateLayer(layer.id, { y: Math.max(-10, Number((layer.y - step).toFixed(2))) });
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        updateLayer(layer.id, { y: Math.min(95, Number((layer.y + step).toFixed(2))) });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteLayer(layer.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, readOnly, scene.layers, updateLayer]);

  const startPointerDrag = (
    e: React.PointerEvent,
    layer: DesignLayer,
    mode: "move" | "resize"
  ) => {
    if (readOnly) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(layer.id);
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = layer.x;
    const origY = layer.y;
    const origW = layer.w;
    const origH = layer.h;

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startX) / rect.width) * 100;
      const dyPct = ((ev.clientY - startY) / rect.height) * 100;
      if (mode === "move") {
        let nx = Math.max(-10, Math.min(95, origX + dxPct));
        let ny = Math.max(-10, Math.min(95, origY + dyPct));
        const centerX = nx + origW / 2;
        const centerY = ny + origH / 2;
        if (Math.abs(centerX - 50) < 1.8) {
          nx = 50 - origW / 2;
          setSnapX(true);
        } else {
          setSnapX(false);
        }
        if (Math.abs(centerY - 50) < 1.8) {
          ny = 50 - origH / 2;
          setSnapY(true);
        } else {
          setSnapY(false);
        }
        updateLayer(layer.id, { x: Number(nx.toFixed(2)), y: Number(ny.toFixed(2)) });
      } else {
        const nw = Math.max(6, Math.min(105, origW + dxPct));
        const nh = Math.max(4, Math.min(105, origH + dyPct));
        updateLayer(layer.id, { w: Number(nw.toFixed(2)), h: Number(nh.toFixed(2)) });
      }
    };

    const onUp = () => {
      setSnapX(false);
      setSnapY(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleUploadPhoto = async (file: File, target: "layer" | "background") => {
    setBusyMsg("Uploading image...");
    setErrMsg(null);
    try {
      const att = await api.uploadFile(file);
      if (target === "background") {
        updateBackground({ image_id: att.id });
      } else {
        addLayer({
          id: `img-${Date.now().toString(36)}`,
          type: "image",
          x: 24,
          y: 24,
          w: 52,
          h: 52,
          image_id: att.id,
          fit: "contain",
          radius: 0,
          shadow: true,
          opacity: 1,
        });
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Image upload failed");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleRemoveLayerBg = async (layer: DesignLayer) => {
    if (!layer.image_id) return;
    setBusyMsg("Removing background...");
    setErrMsg(null);
    try {
      const cutout = await api.removeBackground(layer.image_id);
      updateLayer(layer.id, { image_id: cutout.id, shadow: true });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Background removal failed");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleGenerateAiArt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    setBusyMsg("Generating image...");
    setErrMsg(null);
    try {
      const size =
        scene.preset === "ig-story"
          ? "1024x1792"
          : scene.preset === "tv-menu"
            ? "1792x1024"
            : "1024x1024";
      const gen = await api.generateImage({ prompt: aiPrompt.trim(), size });
      if (aiTarget === "background") {
        updateBackground({ image_id: gen.id, overlay_opacity: 0.25 });
      } else {
        addLayer({
          id: `gen-${Date.now().toString(36)}`,
          type: "image",
          x: 20,
          y: 22,
          w: 60,
          h: 56,
          image_id: gen.id,
          fit: "contain",
          radius: 16,
          shadow: true,
          opacity: 1,
        });
      }
      setAiPrompt("");
      setAiGenOpen(false);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Image generation failed");
    } finally {
      setBusyMsg(null);
    }
  };

  const dims = DESIGN_PRESETS[scene.preset] || DESIGN_PRESETS["ig-square"];
  const bgCss = scene.background.gradient_to
    ? `linear-gradient(${scene.background.gradient_angle ?? 135}deg, ${scene.background.color}, ${scene.background.gradient_to})`
    : scene.background.color;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadPhoto(f, "layer");
          e.target.value = "";
        }}
      />
      <input
        ref={bgPhotoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadPhoto(f, "background");
          e.target.value = "";
        }}
      />

      {/* Top Design Controls */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-cab-edge/80 bg-cab/60 px-3 py-2">
        <select
          disabled={readOnly}
          value={scene.preset}
          onChange={(e) => setPreset(e.target.value as DesignPreset)}
          className="rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink focus:border-alpine/60 focus:outline-none"
        >
          {(Object.keys(DESIGN_PRESETS) as DesignPreset[]).map((key) => (
            <option key={key} value={key} className="bg-cab">
              {DESIGN_PRESETS[key].short}
            </option>
          ))}
        </select>

        <div className="relative">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              setLayersOpen((v) => !v);
              setTemplatesOpen(false);
            }}
            title="View & select overlapping layers"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] transition ${
              layersOpen
                ? "border-alpine/60 bg-alpine/15 text-alpine"
                : "border-cab-edge bg-lcd text-ink hover:border-alpine/60"
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>Layers ({scene.layers.length})</span>
          </button>
          {layersOpen && (
            <div className="mm-panel absolute left-0 top-full z-30 mt-1 max-h-64 w-64 space-y-1 overflow-y-auto rounded-xl p-1.5 shadow-xl">
              <div className="px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                Front to Back
              </div>
              {scene.layers.length === 0 ? (
                <p className="px-2 py-3 text-center font-mono text-[11px] text-muted">
                  No layers yet
                </p>
              ) : (
                [...scene.layers].reverse().map((l) => {
                  const active = l.id === selectedId;
                  const label =
                    l.type === "text" || l.type === "badge"
                      ? (l.text || l.type).replace(/\s+/g, " ").slice(0, 26)
                      : l.type === "image"
                        ? "Photo / Cutout"
                        : "Shape";
                  return (
                    <div
                      key={l.id}
                      className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
                        active
                          ? "border-alpine/60 bg-alpine/12 text-ink"
                          : "border-transparent bg-lcd/60 text-muted hover:text-ink"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(l.id);
                          setLayersOpen(false);
                        }}
                        className="rosey-row-btn flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span className="rounded bg-cab px-1 py-0.5 font-mono text-[9px] uppercase text-muted">
                          {l.type}
                        </span>
                        <span className="truncate text-ink">{label}</span>
                      </button>
                      <button
                        type="button"
                        title="Bring forward"
                        onClick={() => moveLayerOrder(l.id, "up")}
                        className="rounded p-0.5 text-muted hover:text-ink"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Send backward"
                        onClick={() => moveLayerOrder(l.id, "down")}
                        className="rounded p-0.5 text-muted hover:text-ink"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={() => deleteLayer(l.id)}
                        className="rounded p-0.5 text-muted hover:text-danger"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              setTemplatesOpen((v) => !v);
              setLayersOpen(false);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
          >
            <LayoutTemplate className="h-3 w-3 text-alpine" />
            Templates
          </button>
          {templatesOpen && (
            <div className="mm-panel absolute left-0 top-full z-30 mt-1 w-44 rounded-xl p-1 shadow-xl">
              {DESIGN_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    commit(createDefaultDesignScene(tpl.id));
                    setSelectedId(null);
                    setTemplatesOpen(false);
                  }}
                  className="rosey-row-btn block w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-ink hover:bg-cab-hi"
                >
                  {tpl.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {!readOnly && (
          <>
            <button
              type="button"
              onClick={() =>
                addLayer({
                  id: `txt-${Date.now().toString(36)}`,
                  type: "text",
                  x: 15,
                  y: 42,
                  w: 70,
                  h: 16,
                  text: "Your Headline",
                  font: "display",
                  font_size: 56,
                  bold: true,
                  align: "center",
                  color: "#ffffff",
                  shadow: true,
                  opacity: 1,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
            >
              <Type className="h-3 w-3 text-alpine" />
              Text
            </button>
            <button
              type="button"
              onClick={() =>
                addLayer({
                  id: `bdg-${Date.now().toString(36)}`,
                  type: "badge",
                  x: 32,
                  y: 78,
                  w: 36,
                  h: 8,
                  text: "NEW DROP",
                  font: "mono",
                  font_size: 28,
                  bold: true,
                  align: "center",
                  color: "#10211a",
                  bg_color: "#e4c265",
                  radius: 999,
                  shadow: true,
                  opacity: 1,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
            >
              <Tag className="h-3 w-3 text-gold" />
              Badge
            </button>
            <button
              type="button"
              onClick={() =>
                addLayer({
                  id: `shp-${Date.now().toString(36)}`,
                  type: "shape",
                  x: 20,
                  y: 35,
                  w: 60,
                  h: 30,
                  bg_color: "#1a342a",
                  radius: 28,
                  shadow: false,
                  opacity: 0.85,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
            >
              <Square className="h-3 w-3 text-cyan" />
              Shape
            </button>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
            >
              <ImagePlus className="h-3 w-3 text-alpine" />
              Photo
            </button>
            {imageGenEnabled && (
              <button
                type="button"
                onClick={() => setAiGenOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-alpine/50 bg-alpine/12 px-2 py-1 font-mono text-[11px] font-semibold text-alpine hover:bg-alpine/20"
              >
                {isRosey ? (
                  <WandSparkles className="h-3 w-3" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                AI Art
              </button>
            )}
          </>
        )}

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => exportDesignPng(scene, title)}
            title="Download full-resolution PNG"
            className="inline-flex items-center gap-1 rounded-md bg-alpine px-2 py-1 font-mono text-[11px] font-bold text-room hover:brightness-110"
          >
            <Download className="h-3 w-3" />
            PNG
          </button>
          <button
            type="button"
            onClick={() => exportDesignPdf(scene, title)}
            title="Download print-ready PDF"
            className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60"
          >
            <Download className="h-3 w-3" />
            PDF
          </button>
        </div>
      </div>

      {/* Optional AI Image Generator Inline Bar */}
      {aiGenOpen && imageGenEnabled && (
        <form
          onSubmit={handleGenerateAiArt}
          className="flex flex-wrap items-center gap-2 border-b border-cab-edge bg-cab/80 px-3 py-2"
        >
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Describe artwork/backdrop (e.g. 'moody emerald velvet and pine leaves, no text')..."
            className="mm-lcd min-w-[200px] flex-1 rounded-lg px-2.5 py-1.5 text-xs text-ink placeholder-muted/60 focus:border-alpine/60 focus:outline-none"
          />
          <select
            value={aiTarget}
            onChange={(e) => setAiTarget(e.target.value as "layer" | "background")}
            className="rounded-md border border-cab-edge bg-lcd px-2 py-1.5 font-mono text-[11px] text-ink"
          >
            <option value="background" className="bg-cab">
              As Background
            </option>
            <option value="layer" className="bg-cab">
              As Layer
            </option>
          </select>
          <button
            type="submit"
            disabled={Boolean(busyMsg) || !aiPrompt.trim()}
            className="rounded-md bg-alpine px-3 py-1.5 font-mono text-[11px] font-bold text-room hover:brightness-110 disabled:opacity-40"
          >
            Generate
          </button>
        </form>
      )}

      {(busyMsg || errMsg) && (
        <div
          className={`flex items-center justify-between border-b px-3 py-1 font-mono text-[11px] ${
            errMsg
              ? "border-danger/40 bg-danger/10 text-red-300"
              : "border-alpine/30 bg-alpine/10 text-alpine"
          }`}
        >
          <span>{errMsg || busyMsg}</span>
          {errMsg && (
            <button type="button" onClick={() => setErrMsg(null)} className="underline">
              dismiss
            </button>
          )}
        </div>
      )}

      {/* Interactive Scaled Artboard */}
      <div
        onClick={() => {
          setSelectedId(null);
          setInlineEditId(null);
          setLayersOpen(false);
          setTemplatesOpen(false);
        }}
        className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-room/80 p-4"
      >
        <div
          ref={boardRef}
          style={{
            aspectRatio: `${dims.width} / ${dims.height}`,
            background: bgCss,
            maxHeight: "100%",
            maxWidth: "100%",
            width: dims.width >= dims.height ? "100%" : "auto",
            height: dims.height > dims.width ? "100%" : "auto",
            containerType: "inline-size",
          }}
          className="relative overflow-hidden rounded-xl border border-cab-edge shadow-2xl select-none"
        >
          {scene.background.image_id && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/files/${scene.background.image_id}`}
                alt=""
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
              {(scene.background.overlay_opacity ?? 0.25) > 0 && (
                <div
                  style={{ opacity: scene.background.overlay_opacity ?? 0.25 }}
                  className="pointer-events-none absolute inset-0 bg-black"
                />
              )}
            </>
          )}

          {/* Snap-to-center guides */}
          {snapX && (
            <div className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-px bg-alpine/80" />
          )}
          {snapY && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 z-30 h-px bg-alpine/80" />
          )}

          {scene.layers.map((layer) => {
            const isSel = layer.id === selectedId;
            const isInlineEditing = layer.id === inlineEditId && !readOnly;
            return (
              <div
                key={layer.id}
                onPointerDown={(e) => {
                  if (isInlineEditing) return;
                  startPointerDrag(e, layer, "move");
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedId(layer.id);
                  if (inlineEditId && inlineEditId !== layer.id) setInlineEditId(null);
                }}
                onDoubleClick={(e) => {
                  if (readOnly) return;
                  if (layer.type === "text" || layer.type === "badge") {
                    e.stopPropagation();
                    setSelectedId(layer.id);
                    setInlineEditId(layer.id);
                  }
                }}
                style={{
                  left: `${layer.x}%`,
                  top: `${layer.y}%`,
                  width: `${layer.w}%`,
                  height: `${layer.h}%`,
                  opacity: layer.opacity ?? 1,
                  filter: layer.shadow ? "drop-shadow(0 8px 18px rgba(0,0,0,0.42))" : undefined,
                }}
                className={`absolute ${isInlineEditing ? "cursor-text" : "cursor-move"} ${
                  isSel ? "ring-2 ring-alpine ring-offset-1 ring-offset-transparent" : ""
                }`}
              >
                {layer.type === "shape" && (
                  <div
                    style={{
                      backgroundColor: layer.bg_color || "#1b362b",
                      borderRadius: `${Math.min(layer.radius ?? 24, 999)}px`,
                    }}
                    className="h-full w-full"
                  />
                )}

                {layer.type === "badge" && (
                  <div
                    style={{
                      backgroundColor: layer.bg_color || "#e4c265",
                      color: layer.color || "#10211a",
                      borderRadius: `${Math.min(layer.radius ?? 999, 999)}px`,
                      fontFamily: fontFamilyCss(layer.font),
                      fontWeight: layer.bold !== false ? 700 : 500,
                      fontSize: `${(((layer.font_size ?? 28) * (Math.min(dims.width, dims.height) / 1080)) / dims.width) * 100}cqw`,
                    }}
                    className="flex h-full w-full items-center justify-center px-2 text-center leading-tight"
                  >
                    {isInlineEditing ? (
                      <input
                        autoFocus
                        value={layer.text || ""}
                        onChange={(e) => updateLayer(layer.id, { text: e.target.value })}
                        onBlur={() => setInlineEditId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Escape") setInlineEditId(null);
                        }}
                        className="w-full bg-transparent text-center focus:outline-none"
                      />
                    ) : (
                      <span className="truncate">{layer.text}</span>
                    )}
                  </div>
                )}

                {layer.type === "text" && (
                  <div
                    style={{
                      color: layer.color || "#ffffff",
                      fontFamily: fontFamilyCss(layer.font),
                      fontWeight: layer.bold !== false ? 700 : 400,
                      textAlign: layer.align || "center",
                      fontSize: `${(((layer.font_size ?? 48) * (Math.min(dims.width, dims.height) / 1080)) / dims.width) * 100}cqw`,
                    }}
                    className="flex h-full w-full items-center whitespace-pre-wrap leading-tight"
                  >
                    {isInlineEditing ? (
                      <textarea
                        autoFocus
                        value={layer.text || ""}
                        onChange={(e) => updateLayer(layer.id, { text: e.target.value })}
                        onBlur={() => setInlineEditId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setInlineEditId(null);
                        }}
                        style={{ textAlign: layer.align || "center" }}
                        className="h-full w-full resize-none bg-transparent focus:outline-none"
                      />
                    ) : (
                      <span className="w-full">{layer.text}</span>
                    )}
                  </div>
                )}

                {layer.type === "image" && layer.image_id && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/files/${layer.image_id}`}
                    alt=""
                    draggable={false}
                    style={{ borderRadius: `${layer.radius ?? 0}px` }}
                    className={`pointer-events-none h-full w-full ${
                      layer.fit === "cover" ? "object-cover" : "object-contain"
                    }`}
                  />
                )}

                {isSel && !readOnly && (
                  <div
                    onPointerDown={(e) => startPointerDrag(e, layer, "resize")}
                    title="Drag to resize"
                    className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-room bg-alpine shadow"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact Property Inspector (Selected Layer OR Background) */}
      {!readOnly && (
        <div className="border-t border-cab-edge bg-cab/90 px-3 py-2.5 text-xs">
          {selectedLayer ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-alpine/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-alpine">
                  {selectedLayer.type}
                </span>

                {(selectedLayer.type === "text" || selectedLayer.type === "badge") && (
                  <>
                    <select
                      value={selectedLayer.font || "sans"}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, { font: e.target.value as DesignFont })
                      }
                      className="rounded border border-cab-edge bg-lcd px-1.5 py-0.5 font-mono text-[11px] text-ink"
                    >
                      <option value="display" className="bg-cab">
                        Serif Display
                      </option>
                      <option value="sans" className="bg-cab">
                        Rounded Sans
                      </option>
                      <option value="mono" className="bg-cab">
                        Mono
                      </option>
                    </select>
                    <input
                      type="number"
                      min={14}
                      max={150}
                      value={selectedLayer.font_size ?? 44}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, {
                          font_size: Math.max(14, Math.min(150, Number(e.target.value) || 32)),
                        })
                      }
                      title="Font size"
                      className="w-14 rounded border border-cab-edge bg-lcd px-1.5 py-0.5 font-mono text-[11px] text-ink"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateLayer(selectedLayer.id, { bold: selectedLayer.bold === false })
                      }
                      title="Toggle bold"
                      className={`rounded border p-1 ${
                        selectedLayer.bold !== false
                          ? "border-alpine/60 bg-alpine/15 text-alpine"
                          : "border-cab-edge bg-lcd text-muted"
                      }`}
                    >
                      <Bold className="h-3 w-3" />
                    </button>
                    <label className="inline-flex items-center gap-1 font-mono text-[10px] text-muted">
                      Text
                      <input
                        type="color"
                        value={selectedLayer.color || "#ffffff"}
                        onChange={(e) => updateLayer(selectedLayer.id, { color: e.target.value })}
                        className="h-5 w-6 cursor-pointer rounded border border-cab-edge bg-transparent"
                      />
                    </label>
                  </>
                )}

                {selectedLayer.type === "text" && (
                  <div className="inline-flex rounded border border-cab-edge bg-lcd p-0.5">
                    {(["left", "center", "right"] as const).map((al) => (
                      <button
                        key={al}
                        type="button"
                        onClick={() => updateLayer(selectedLayer.id, { align: al })}
                        className={`rounded p-0.5 ${
                          (selectedLayer.align || "center") === al
                            ? "bg-alpine/20 text-alpine"
                            : "text-muted"
                        }`}
                      >
                        {al === "left" ? (
                          <AlignLeft className="h-3 w-3" />
                        ) : al === "center" ? (
                          <AlignCenter className="h-3 w-3" />
                        ) : (
                          <AlignRight className="h-3 w-3" />
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {(selectedLayer.type === "badge" || selectedLayer.type === "shape") && (
                  <label className="inline-flex items-center gap-1 font-mono text-[10px] text-muted">
                    Fill
                    <input
                      type="color"
                      value={selectedLayer.bg_color || "#e4c265"}
                      onChange={(e) => updateLayer(selectedLayer.id, { bg_color: e.target.value })}
                      className="h-5 w-6 cursor-pointer rounded border border-cab-edge bg-transparent"
                    />
                  </label>
                )}

                {selectedLayer.type === "image" && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyMsg)}
                      onClick={() => handleRemoveLayerBg(selectedLayer)}
                      className="inline-flex items-center gap-1 rounded border border-alpine/50 bg-alpine/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-alpine hover:bg-alpine/20 disabled:opacity-40"
                    >
                      <Scissors className="h-3 w-3" />
                      Remove BG
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateLayer(selectedLayer.id, {
                          fit: selectedLayer.fit === "cover" ? "contain" : "cover",
                        })
                      }
                      className="rounded border border-cab-edge bg-lcd px-2 py-0.5 font-mono text-[10px] text-muted hover:text-ink"
                    >
                      Fit: {selectedLayer.fit || "contain"}
                    </button>
                  </>
                )}

                <label className="inline-flex items-center gap-1 font-mono text-[10px] text-muted">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedLayer.shadow)}
                    onChange={(e) => updateLayer(selectedLayer.id, { shadow: e.target.checked })}
                    className="accent-alpine"
                  />
                  Shadow
                </label>

                <div className="ml-auto flex items-center gap-0.5">
                  <button
                    type="button"
                    title="Bring forward"
                    onClick={() => moveLayerOrder(selectedLayer.id, "up")}
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Send backward"
                    onClick={() => moveLayerOrder(selectedLayer.id, "down")}
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Duplicate layer"
                    onClick={() => duplicateLayer(selectedLayer)}
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-ink"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Delete layer"
                    onClick={() => deleteLayer(selectedLayer.id)}
                    className="rounded p-1 text-muted hover:bg-cab-hi hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {(selectedLayer.type === "text" || selectedLayer.type === "badge") && (
                <textarea
                  rows={selectedLayer.type === "badge" ? 1 : 2}
                  value={selectedLayer.text || ""}
                  onChange={(e) => updateLayer(selectedLayer.id, { text: e.target.value })}
                  placeholder="Edit text..."
                  className="mm-lcd w-full resize-none rounded-lg px-2.5 py-1.5 text-xs text-ink focus:border-alpine/60 focus:outline-none"
                />
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                Background
              </span>
              <label className="inline-flex items-center gap-1 font-mono text-[10px] text-muted">
                Color
                <input
                  type="color"
                  value={scene.background.color || "#10211a"}
                  onChange={(e) => updateBackground({ color: e.target.value })}
                  className="h-5 w-6 cursor-pointer rounded border border-cab-edge bg-transparent"
                />
              </label>
              <label className="inline-flex items-center gap-1 font-mono text-[10px] text-muted">
                <input
                  type="checkbox"
                  checked={Boolean(scene.background.gradient_to)}
                  onChange={(e) =>
                    updateBackground({
                      gradient_to: e.target.checked ? "#234a38" : null,
                    })
                  }
                  className="accent-alpine"
                />
                Gradient
              </label>
              {scene.background.gradient_to && (
                <input
                  type="color"
                  value={scene.background.gradient_to}
                  onChange={(e) => updateBackground({ gradient_to: e.target.value })}
                  className="h-5 w-6 cursor-pointer rounded border border-cab-edge bg-transparent"
                />
              )}
              <button
                type="button"
                onClick={() => bgPhotoInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded border border-cab-edge bg-lcd px-2 py-0.5 font-mono text-[10px] text-ink hover:border-alpine/60"
              >
                <ImagePlus className="h-3 w-3 text-alpine" />
                {scene.background.image_id ? "Swap Photo" : "BG Photo"}
              </button>
              {scene.background.image_id && (
                <button
                  type="button"
                  onClick={() => updateBackground({ image_id: null })}
                  className="font-mono text-[10px] text-muted underline hover:text-danger"
                >
                  Clear photo
                </button>
              )}
              <span className="ml-auto font-mono text-[10px] text-muted">
                Click to drag/resize · Double-click text to edit
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
