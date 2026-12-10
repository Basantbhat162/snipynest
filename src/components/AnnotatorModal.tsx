import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { readDraft, saveDraft, discardDraft } from "../annotation/drafts";
import { invoke } from "@tauri-apps/api/core";
import type { Clip } from "../types/clip";
import { AnnotationDocument, drawAnnotation, readableTextColor } from "../annotation/document";
import { loadMarkupStyle, loadOpeningTool, saveMarkupStyle, saveOpeningTool, type MarkupStyle } from "../annotation/markup-style";
import { currentPixelRatio, previewPixelRatio, subscribePixelRatio } from "../lib/pixelRatio";
import { translateAction } from "../annotation/hit-test";
import type { AnnotationAction, AnnotationTool } from "../annotation/document";
import { adjustCrop, initialCrop, cropChangesImage } from "../annotation/crop";
import type { CropEdge } from "../annotation/crop";
import { boundedRectangle, imagePoint } from "../annotation/geometry";
import type { Rectangle } from "../annotation/geometry";
import "./Annotator.css";
import {perfMark} from "../lib/perf";
import {clipImageUrl} from "../lib/media";
import {RegionToolbar} from "./RegionToolbar";
import type {RecordControls} from "./RegionToolbar";
import {recordArea, allDisplaysArea} from "../recording/area";
import {captureScreen} from "../annotation/region-layout";
import {messageOf, toolForKey, toolHint, tools, type CropMode, type EditorMode, type ExportAction} from "./annotator/model";
import {AnnotatorHeader} from "./annotator/AnnotatorHeader";
import {QuickBar, type EditorMenu} from "./annotator/QuickBar";
import {swallowNextClick} from "../lib/menuGuard";
import {CropOverlay} from "./annotator/CropOverlay";
import {SelectionDim} from "./annotator/SelectionDim";
import {Loupe} from "./annotator/Loupe";
import {CropActions} from "./annotator/CropActions";
import {EditorFeedback, ZoomPill} from "./annotator/Feedback";
import {ClosePrompt, RegionContextMenu} from "./annotator/Dialogs";
import type {RegionMenuItem} from "./annotator/Dialogs";
import {Monitor, Scissors, Video, X} from "lucide-react";

/** A text label being typed or changed in place. `index` is the label being changed, or null. */
type TextEdit = {x: number; y: number; index: number | null; value: string; color: string; width: number; background: boolean};
const fontPx = (width: number) => Math.max(16, width * 5);
let measurer: CanvasRenderingContext2D | null | undefined;
/** The widest line in a font, as the canvas will draw it. */
function textWidth(lines: string[], font: string, size: number) {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return Math.max(0, ...lines.map(line => line.length)) * size * 0.6;
  measurer.font = font;
  return Math.max(0, ...lines.map(line => measurer!.measureText(line).width));
}

interface AnnotatorModalProps {
  regionCapture?: {id: string; image: string; screens?: Rectangle[]; main?: {x: number; y: number}; numbers?: number[]; sourceDecoded?:()=>void};
  quickCrop?: boolean;
  clip: Clip | null;
  onClose: () => void;
  onSave: (dataBase64: string, originalId?: string) => Promise<void>;
  onCopyResult: (dataBase64: string) => Promise<void>;
  onCopySelection?: (selection: Rectangle) => Promise<void>;
  /** Opened from the side panel: the editor takes a large window and docks back on close. */
  docked?: boolean;
  /** Moves a frameless docked editor window by its title bar (the host owns that command). */
  onMoveWindow?: () => Promise<void>;
  /** The snip screen's Record mode: the selection becomes the area to record. */
  record?: Pick<RecordControls, "active" | "onMode" | "recording" | "systemAudio" | "mic" | "input" | "onSound"> & {onStart: (area: Rectangle) => Promise<void>; /** Recording every display together is available. */ allDisplays?: boolean};
}
export function AnnotatorModal({
  regionCapture,
  quickCrop = false,
  clip,
  onClose,
  onSave,
  onCopyResult,
  onCopySelection,
  docked = false,
  onMoveWindow,
  record,
}: AnnotatorModalProps) {
  const [mode, setMode] = useState<EditorMode>("inline");
  const [closePrompt, setClosePrompt] = useState(false);
  const closingRef = useRef(false);
  const shownRef = useRef(false);
  const promptRef = useRef<HTMLDivElement>(null);
  const spaceHeld = useRef(false);
  const switchMode = async (next: EditorMode) => {
    if (busyRef.current || gestureRef.current || cropDrag.current) return;
    try { await invoke("set_editor_mode", { mode: next }); setMode(next); }
    catch(e) { setError(messageOf(e)); }
  };
  const finishClose = async () => {
    if (regionCapture) await invoke("cancel_region_capture", {id: regionCapture.id});
    else await invoke("set_editor_mode", { mode: "inline" });
    onClose();
  };
  const previewRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const documentRef = useRef<AnnotationDocument | null>(null);
  const gestureRef = useRef<{
    id: number;
    action: AnnotationAction;
    clientX: number;
    clientY: number;
    scrollLeft: number;
    scrollTop: number;
    /** Select tool: the annotation being moved, its original and where the drag began. */
    move?: { index: number; original: AnnotationAction; from: { x: number; y: number }; edit?: boolean };
  } | null>(null);
  const frameRef = useRef<number | null>(null);
  // Snips and Quick crop start in Crop; Edit opens ready to mark up with the last drawing tool.
  const openingTool = (): AnnotationTool => regionCapture || quickCrop ? "crop" : loadOpeningTool();
  const [tool, setTool] = useState<AnnotationTool>(openingTool);
  useEffect(() => saveOpeningTool(tool), [tool]);
  const storedStyle = useRef<MarkupStyle | null>(null);
  storedStyle.current ??= loadMarkupStyle();
  const [color, setColor] = useState(storedStyle.current.color);
  const [width, setWidth] = useState(storedStyle.current.width);
  useEffect(() => saveMarkupStyle({ color, width }), [color, width]);
  const [textBackground, setTextBackground] = useState(false);
  // The Select tool's chosen annotation, by its index in the document history.
  const [selected, setSelectedState] = useState<number | null>(null);
  // Painting runs in animation frames scheduled by earlier renders, so it reads these refs.
  const selectedRef = useRef<number | null>(null);
  const setSelected = (value: number | null) => { selectedRef.current = value; setSelectedState(value); };
  const toolRef = useRef(tool);
  toolRef.current = tool;
  // The next step placed starts again at 1; later steps count on from it.
  const [restartSteps, setRestartSteps] = useState(false);
  const [text, setText] = useState("");
  const cropDrag = useRef<{id:number;x:number;y:number;rect:Rectangle;edge:CropEdge | "pan";scrollLeft:number;scrollTop:number}|null>(null);
  const [aspect, setAspect] = useState(0);
  const [cropMode, setCropMode] = useState<CropMode>("adjust");
  const cropRef = useRef<HTMLDivElement>(null);
  const [crop, setCrop] = useState<Rectangle | null>(null);
  const recordActive = !!record?.active;
  const [starting, setStarting] = useState(false);
  const recordAreaPixels = recordActive && crop ? recordArea(crop, regionCapture?.screens ?? []) : null;
  const startRecording = async () => {
    if (!record || !recordAreaPixels || starting || busyRef.current || gestureRef.current || cropDrag.current) return;
    setStarting(true);
    try { await record.onStart(recordAreaPixels); }
    catch (e) { setError(messageOf(e)); setStarting(false); }
  };
  // null means Fit; otherwise zoom is absolute image scale and survives host resizing.
  const [zoom, setZoom] = useState<number | null>(null);
  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [regionBounds, setRegionBounds] = useState<Rectangle | null>(null);
  const [contextMenu, setContextMenu] = useState<{x:number;y:number;screen:number} | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<ExportAction | null>(null);
  const busyRef = useRef(false);
  const [drawing, setDrawing] = useState(false);
  // The More menu or the colour and size popover; only one is open at a time.
  const [menu, setMenu] = useState<EditorMenu>(null);
  const [textEdit, setTextEditState] = useState<TextEdit | null>(null);
  // Pointer and key handlers run before React re-renders, so they read the open label here.
  const textEditRef = useRef<TextEdit | null>(null);
  const setTextEdit = (value: TextEdit | null) => { textEditRef.current = value; setTextEditState(value); };
  const image = documentRef.current?.canvas;
  const cropChanged = cropChangesImage(crop, image?.width ?? 0, image?.height ?? 0);
  const fit = image
    ? Math.min(
        1,
        Math.max(1, viewport.width - (regionCapture ? 0 : 32)) / image.width,
        Math.max(1, viewport.height - (regionCapture ? 0 : 32)) / image.height,
      )
    : 1;
  const scale = zoom ?? fit;
  const maxZoom = 4;
  const displayWidth = Math.max(1, Math.round((image?.width ?? 1) * scale));
  const displayHeight = Math.max(1, Math.round((image?.height ?? 1) * scale));
  const previewWidth = Math.min(displayWidth, Math.max(1, viewport.width));
  const previewHeight = Math.min(displayHeight, Math.max(1, viewport.height));
  // Physical display locations stay fixed while the image itself zooms or pans.
  const captureScreens=regionCapture?.screens?.map(screen=>({x:screen.x*fit,y:screen.y*fit,width:screen.width*fit,height:screen.height*fit}));

  const updateRegionBounds = () => {
    if (!regionCapture || !crop || !containerRef.current) {setRegionBounds(null);return;}
    const bounds = containerRef.current.getBoundingClientRect();
    const next = {x:bounds.left+crop.x*scale,y:bounds.top+crop.y*scale,width:crop.width*scale,height:crop.height*scale};
    setRegionBounds(previous => previous && Object.keys(next).every(key => previous[key as keyof Rectangle] === next[key as keyof Rectangle]) ? previous : next);
  };
  useLayoutEffect(updateRegionBounds, [crop, scale, viewport, regionCapture?.id]);

  const selectTool = (id: AnnotationTool) => {
    commitText();
    setTool(id);
    setSelected(null);
    if (quickCrop) {
      if (id === "crop" && !crop && image) setCrop(initialCrop(image.width, image.height, aspect));
    } else setCrop(id === "crop" && image ? initialCrop(image.width, image.height, aspect) : null);
    if (id === "crop") setCropMode("adjust");
    setStatus("");
  };

  const changeZoom = (direction: number) => {
    if (!image || busyRef.current || gestureRef.current || cropDrag.current || closePrompt) return;
    setZoom(value => Math.min(maxZoom, Math.max(fit, (value ?? fit) * (direction > 0 ? 1.5 : 1 / 1.5))));
  };
  // Menus close like Windows menus. A press outside the More menu, its button included, only
  // closes it. The colour popover closes on any press outside it, which still reaches the tools.
  useEffect(() => {
    if (!menu) return;
    const inside = (target: EventTarget | null) => target instanceof Element && !!target.closest("[data-editor-menu]");
    const away = (event: PointerEvent) => {
      if (inside(event.target)) return;
      const toggle = event.target instanceof Element && !!event.target.closest("[data-menu-toggle]");
      if (menu.kind === "more" || toggle) { event.stopPropagation(); swallowNextClick(); }
      setMenu(null);
    };
    const wheel = (event: WheelEvent) => { if (!inside(event.target)) setMenu(null); };
    const gone = () => setMenu(null);
    addEventListener("pointerdown", away, true);
    addEventListener("wheel", wheel, {capture: true, passive: true});
    addEventListener("blur", gone);
    addEventListener("resize", gone);
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-editor-menu] button:not(:disabled), [data-editor-menu] input")?.focus());
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointerdown", away, true);
      removeEventListener("wheel", wheel, true);
      removeEventListener("blur", gone);
      removeEventListener("resize", gone);
    };
  }, [menu]);
  const closeMenu = () => {
    const kind = menu?.kind;
    setMenu(null);
    if (kind) document.querySelector<HTMLElement>(`[data-menu-toggle="${kind}"]`)?.focus();
  };
  // A docked panel is too narrow to edit in: the editor asks for its own large window at once.
  useEffect(() => { if (docked && !regionCapture) void switchMode("window"); }, [clip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Types a new label at an image point; the pointer sits in the middle of its first line. */
  const startText = (point: {x: number; y: number}) => {
    setSelected(null);
    setTextEdit({x: point.x, y: Math.max(0, point.y - fontPx(width) / 2), index: null, value: "", color, width, background: textBackground});
  };
  /** Opens an existing label for typing; the canvas draws it without that label meanwhile. */
  const beginTextEdit = (index: number) => {
    const doc = documentRef.current, action = doc?.actionAt(index);
    if (!doc || !action || action.tool !== "text") return;
    doc.previewWithout(index);
    setSelected(null);
    setTextEdit({x: action.points[0].x, y: action.points[0].y, index, value: action.text ?? "", color: action.color, width: action.width, background: !!action.background});
    requestPaint();
  };
  /** Finishes the open label: a new one is added, a changed one replaced, an emptied one removed. */
  function commitText() {
    const edit = textEditRef.current, doc = documentRef.current;
    if (!edit) return;
    setTextEdit(null);
    if (!doc) return;
    const value = edit.value.replace(/\s+$/, "");
    const next: AnnotationAction = {tool: "text", points: [{x: edit.x, y: edit.y}], color: edit.color, width: edit.width, text: value, ...(edit.background ? {background: true} : {})};
    if (edit.index === null) {
      if (value.trim()) { doc.commit(next); setRevision(v => v + 1); }
    } else {
      doc.previewWithout(null);
      const before = doc.actionAt(edit.index);
      const same = before && before.text === value && before.color === edit.color && before.width === edit.width && !!before.background === edit.background;
      if (!same) { doc.replace(edit.index, value.trim() ? {...before!, ...next, points: before!.points} : null); setRevision(v => v + 1); }
    }
    requestPaint();
  }

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.deltaY) changeZoom(event.deltaY < 0 ? 1 : -1);
    };
    stage.addEventListener("wheel", wheel, {passive: false});
    return () => stage.removeEventListener("wheel", wheel);
  });

  useEffect(() => {
    if (!clip) return;
    let active = true;
    documentRef.current?.dispose();
    documentRef.current = null;
    gestureRef.current = null;
    cropDrag.current = null;
    closingRef.current = false;
    shownRef.current = false;
    setTool(openingTool());
    setAspect(0);
    setCropMode(regionCapture ? "draw" : "adjust");
    setLoading(true);
    setRevision(0);
    setError("");
    setStatus("");
    setCrop(null);
    setZoom(null);
    setDrawing(false);
    const load = async () => {
      try {
        const draft = quickCrop ? null : await readDraft();
        if (draft?.clip.id === clip.id) {
          const restored = await AnnotationDocument.restore(draft.document);
          if (!active) { restored.dispose(); return; }
          documentRef.current = restored; setCrop(draft.crop); setTool(draft.tool as AnnotationTool); setColor(draft.color); setWidth(draft.width); setText(draft.text);
          setStatus("Recovered your unfinished edit."); setRevision(2); return;
        }
        // Stored originals stream from the media protocol instead of a base64 IPC string.
        const source = regionCapture?.image ?? clipImageUrl(clip);
        const loadedImage = new Image();
        // Keeps the canvas readable for Copy, Save and PDF export (media.rs allows this origin).
        loadedImage.crossOrigin = "anonymous";
        await new Promise<void>((resolve, reject) => {
          loadedImage.onload = () => resolve();
          loadedImage.onerror = () =>
            reject(
              new Error(
                "The original image is missing or could not be decoded. Copy the image again.",
              ),
            );
          loadedImage.src = source;
        });
        if (!active) {
          loadedImage.src = "";
          return;
        }
        if (regionCapture) perfMark("snip", "image_decoded");
        documentRef.current = new AnnotationDocument(loadedImage, !!regionCapture);
        if (regionCapture) perfMark("snip", "document_ready");
        setCrop(quickCrop && !regionCapture ? initialCrop(loadedImage.width, loadedImage.height) : null);
        loadedImage.src = "";
        regionCapture?.sourceDecoded?.();
        setRevision((value) => value + 1);
      } catch (loadError) {
        if (active) setError(messageOf(loadError));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
      documentRef.current?.dispose();
      documentRef.current = null;
    };
  }, [clip?.id, loadAttempt]);

  useEffect(() => {
    if (regionCapture && image && !loading && viewport.width>1 && viewport.height>1 && !shownRef.current) {
      shownRef.current=true;
      // The layout effects have already sized and painted the canvas. Hidden WebViews
      // can throttle rAF; waiting for another frame here delays the hotkey unnecessarily.
      perfMark("snip", "show_requested");
      void invoke("show_region_capture", {id: regionCapture.id}).catch(error => setError(messageOf(error)));
    }
  }, [regionCapture?.id, loading, viewport.width, viewport.height]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    setViewport({width:stage.clientWidth,height:stage.clientHeight});
    const observer = new ResizeObserver(([entry]) =>
      setViewport({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const paint = () => {
    const canvas = previewRef.current,
      current = documentRef.current?.canvas,
      container = containerRef.current;
    if (!canvas || !current || !container) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    const canvasBounds = canvas.getBoundingClientRect(),
      imageBounds = container.getBoundingClientRect();
    ctx.scale(canvas.width / previewWidth, canvas.height / previewHeight);
    ctx.translate(
      imageBounds.left - canvasBounds.left,
      imageBounds.top - canvasBounds.top,
    );
    ctx.scale(displayWidth / current.width, displayHeight / current.height);
    ctx.drawImage(current, 0, 0);
    const gesture = gestureRef.current;
    if (
      gesture &&
      gesture.action.tool !== "crop" &&
      gesture.action.tool !== "pan"
    )
      drawAnnotation(ctx, gesture.action, current);
    const chosen = selectedRef.current;
    const outlined = gesture?.move ? gesture.action : chosen !== null ? documentRef.current?.actionAt(chosen) : undefined;
    const box = toolRef.current === "select" && outlined ? documentRef.current?.boundsOf(outlined) : null;
    if (box) {
      const pixel = current.width / Math.max(1, displayWidth);
      ctx.lineWidth = 1.5 * pixel;
      ctx.setLineDash([4 * pixel, 3 * pixel]);
      ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--accent").trim() || "#116b66";
      ctx.strokeRect(box.x - 3 * pixel, box.y - 3 * pixel, box.width + 6 * pixel, box.height + 6 * pixel);
    }
    ctx.restore();
  };
  // Re-size the preview when the window moves to a monitor with another display scale.
  const [pixelRatio, setPixelRatio] = useState(currentPixelRatio());
  useEffect(() => subscribePixelRatio(setPixelRatio), []);
  const requestPaint = () => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      paint();
    });
  };
  useLayoutEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !image) return;
    const dpr = previewPixelRatio(pixelRatio, previewWidth, previewHeight);
    canvas.width = Math.max(1, Math.round(previewWidth * dpr));
    canvas.height = Math.max(1, Math.round(previewHeight * dpr));
    paint();
  }, [
    revision,
    displayWidth,
    displayHeight,
    previewWidth,
    previewHeight,
    loading,
    pixelRatio,
    selected,
    tool,
  ]);
  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const undo = () => {
    if (busyRef.current || gestureRef.current || !documentRef.current?.canUndo)
      return;
    documentRef.current.undo();
    setSelected(null);
    if (!quickCrop) setCrop(null);
    setStatus("");
    setRevision((value) => value + 1);
  };
  const applyCrop = () => {
    if (
      !crop ||
      crop.width < 1 ||
      crop.height < 1 ||
      !documentRef.current ||
      busyRef.current ||
      gestureRef.current ||
      cropDrag.current
    )
      return;
    if (!cropChanged) { setCrop(null); return; }
    documentRef.current.commit({
      tool: "crop",
      crop,
      points: [],
      color,
      width,
    });
    setCrop(null);
    setZoom(null);
    setStatus("Crop applied.");
    setRevision((value) => value + 1);
  };
  const cancelGesture = () => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (gesture?.move) documentRef.current?.previewWithout(null);
    if (gesture && previewRef.current?.hasPointerCapture(gesture.id))
      previewRef.current.releasePointerCapture(gesture.id);
    setDrawing(false);
    requestPaint();
  };
  const cancelCropGesture = (event?: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = cropDrag.current;
    if (!gesture || (event && gesture.id !== event.pointerId)) return;
    cropDrag.current = null;
    setCrop(gesture.rect);
    setDrawing(false);
    if (cropRef.current?.hasPointerCapture(gesture.id)) cropRef.current.releasePointerCapture(gesture.id);
  };
  const startCropGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!crop || !image || busyRef.current || gestureRef.current || cropDrag.current || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.target as HTMLElement;
    const edge = spaceHeld.current ? "pan" : (target.dataset.edge as CropEdge | undefined) ?? "move";
    target.closest<HTMLElement>("button, [tabindex]")?.focus();
    setDrawing(true);
    cropDrag.current = {id: event.pointerId, x: event.clientX, y: event.clientY, rect: crop, edge, scrollLeft: stageRef.current?.scrollLeft ?? 0, scrollTop: stageRef.current?.scrollTop ?? 0};
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const updateCropGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = cropDrag.current;
    if (!gesture || gesture.id !== event.pointerId || !image) return;
    if (gesture.edge === "pan") {
      if (stageRef.current) {
        stageRef.current.scrollLeft = gesture.scrollLeft - (event.clientX - gesture.x);
        stageRef.current.scrollTop = gesture.scrollTop - (event.clientY - gesture.y);
      }
      return;
    }
    setCrop(adjustCrop(gesture.rect, (event.clientX - gesture.x) / scale, (event.clientY - gesture.y) / scale, gesture.edge, image.width, image.height, aspect));
  };
  const finishCropGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (cropDrag.current?.id !== event.pointerId) return;
    updateCropGesture(event);
    cropDrag.current = null;
    setDrawing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const close = () => {
    if (busyRef.current || cropDrag.current) return;
    if (!quickCrop && (revision > 1 || cropChanged || text)) setClosePrompt(true);
    else void finishClose().catch(e => setError(messageOf(e)));
  };
  const keepDraft = async () => {
    if (!clip || !documentRef.current) return;
    try {
      await saveDraft({ clip, savedAt: Date.now(), document: await documentRef.current.snapshotAsync(), crop, tool, color, width, text });
      await finishClose();
    } catch(e) { setError("Draft could not be kept: " + messageOf(e)); }
  };
  // Subscribe once; an IPC listen/unlisten pair on every render used to run per pointer move.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => { const subscription = listen("editor-close-request", () => closeRef.current()); return () => { void subscription.then(f=>f()); }; }, []);
  useEffect(() => {
    if (quickCrop || loading || (revision <= 1 && !cropChanged && !text) || !clip || !documentRef.current) return;
    const timer = setTimeout(() => { if (!closingRef.current && !gestureRef.current && !cropDrag.current && !busyRef.current && documentRef.current) void documentRef.current.snapshotAsync().then(document=>saveDraft({clip, savedAt:Date.now(),document,crop,tool,color,width,text})).catch(e=>setError("Draft recovery unavailable: "+messageOf(e))); }, 900);
    return () => clearTimeout(timer);
  }, [revision, crop, tool, color, width, text, loading]);
  useEffect(() => { if(closePrompt) promptRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [closePrompt]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    modalRef.current?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (menu) {
        const inMenu = event.target instanceof HTMLElement && !!event.target.closest("[data-editor-menu]");
        if (event.key === "Escape" || (event.key === "Tab" && inMenu)) { event.preventDefault(); event.stopImmediatePropagation(); closeMenu(); return; }
        if (inMenu) return;
        setMenu(null);
      }
      if (event.key === "Escape") {
        if (event.target instanceof HTMLElement && event.target.closest("[data-region-popover],[data-region-context]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (busyRef.current) return;
        if (closePrompt) { setClosePrompt(false); return; }
        if (textEditRef.current) { commitText(); modalRef.current?.focus(); return; }
        if (cropDrag.current) {
          cancelCropGesture();
          return;
        }
        if (gestureRef.current) {
          const wasCrop = gestureRef.current.action.tool === "crop";
          cancelGesture();
          if (wasCrop) setCrop(null);
        } else if (selected !== null) setSelected(null);
        else if (quickCrop) close();
        else if (crop) setCrop(null);
        else if (mode === "fullscreen") void switchMode("window");
        else close();
      }
      const editing =
        event.target instanceof HTMLElement &&
        /INPUT|TEXTAREA|SELECT/.test(event.target.tagName);
      if (
        !editing &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if(busyRef.current || gestureRef.current || cropDrag.current || closePrompt) return;
        if(event.shiftKey) { documentRef.current?.redo(); setRevision(v=>v+1); } else undo();
      }
      if (!editing && event.code === "Space") { spaceHeld.current = true; event.preventDefault(); }
      if (event.key === "F11") { event.preventDefault(); if (!regionCapture) void switchMode(mode === "fullscreen" ? "window" : "fullscreen"); }
      // Record mode only chooses an area: no drawing, copying or saving.
      if (recordActive && !editing && event.key === "Enter" && !(event.target instanceof HTMLElement && event.target.closest("button"))) { event.preventDefault(); void startRecording(); }
      if (!editing && !recordActive && event.ctrlKey && event.key === "s") { event.preventDefault(); void exportImage("save"); }
      if (!editing && !recordActive && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") { event.preventDefault(); event.stopImmediatePropagation(); void exportImage("pdf"); }
      if (!editing && !recordActive && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") { event.preventDefault(); event.stopImmediatePropagation(); void exportImage("copy"); }
      if (!editing && event.ctrlKey && ["0","1"].includes(event.key) && !busyRef.current && !gestureRef.current && !cropDrag.current && !closePrompt) { event.preventDefault(); setZoom(event.key === "0" ? null : 1); }
      if (!editing && tool === "select" && selected !== null && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          editSelected(() => null);
          return;
        }
        if (event.key.startsWith("Arrow")) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
          const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
          editSelected(action => translateAction(action, dx, dy));
          return;
        }
      }
      const shortcut = editing || event.repeat || recordActive ? null : toolForKey(event);
      if (shortcut && image && !closePrompt && !busyRef.current && !gestureRef.current && !cropDrag.current && (!regionCapture || crop)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (shortcut !== tool) selectTool(shortcut);
      }
      if (!editing && (event.ctrlKey || event.metaKey) && ["+", "=", "-", "_"].includes(event.key)) {
        event.preventDefault(); event.stopImmediatePropagation();
        changeZoom(event.key === "+" || event.key === "=" ? 1 : -1);
      }
      if (!editing && tool === "crop" && crop && image && event.key.startsWith("Arrow")) {
        event.preventDefault();
        if (busyRef.current || gestureRef.current || cropDrag.current || closePrompt) return;
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const edge = event.target instanceof HTMLElement ? event.target.dataset.edge as CropEdge | undefined : undefined;
        setCrop(adjustCrop(crop, dx, dy, edge ?? "move", image.width, image.height, aspect));
      }
      const activatingButton =
        event.target instanceof HTMLElement && !!event.target.closest("button");
      if (
        !editing &&
        !activatingButton &&
        event.key === "Enter" &&
        !quickCrop &&
        tool === "crop" &&
        crop
      ) {
        event.preventDefault();
        applyCrop();
      }
      if (event.key === "Tab") {
        const focusable = Array.from(
          (closePrompt ? promptRef.current : modalRef.current)?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']",
          ) ?? [],
        );
        const first = focusable[0],
          last = focusable[focusable.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === modalRef.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last ||
            document.activeElement === modalRef.current)
        ) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    const releaseSpace=()=>{spaceHeld.current=false;};
    const blur = () => { releaseSpace(); cancelCropGesture(); if (gestureRef.current) { if (gestureRef.current.action.tool === "crop") setCrop(null); cancelGesture(); } };
    window.addEventListener("keydown", keydown, true); window.addEventListener("keyup",releaseSpace); window.addEventListener("blur",blur);
    return () => { window.removeEventListener("keydown", keydown, true); window.removeEventListener("keyup",releaseSpace); window.removeEventListener("blur",blur); };
  });

  const pointFor = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = documentRef.current!.canvas;
    return imagePoint(
      event.clientX,
      event.clientY,
      containerRef.current!.getBoundingClientRect(),
      current.width,
      current.height,
    );
  };
  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (
      !documentRef.current ||
      busyRef.current ||
      gestureRef.current ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    setStatus("");
    setError("");
    const point = pointFor(event);
    // A click outside an open label finishes it and does nothing else.
    if (textEditRef.current) { commitText(); return; }
    if ((tool === "select" || tool === "text") && !spaceHeld.current) {
      const doc = documentRef.current;
      // About 6 screen pixels of reach at any zoom.
      const hit = doc.hitTest(point, 6 * doc.canvas.width / Math.max(1, displayWidth));
      const original = hit === null ? undefined : doc.actionAt(hit);
      // The Text tool drags a label it lands on, opens it when clicked, and types a new one elsewhere.
      if (tool === "text" && original?.tool !== "text") { startText(point); return; }
      setSelected(hit);
      if (hit === null || !original) { requestPaint(); return; }
      doc.previewWithout(hit);
      const stage = stageRef.current!;
      gestureRef.current = { id: event.pointerId, action: original, clientX: event.clientX, clientY: event.clientY, scrollLeft: stage.scrollLeft, scrollTop: stage.scrollTop, move: { index: hit, original, from: point, edit: tool === "text" } };
      setDrawing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      requestPaint();
      return;
    }
    const action: AnnotationAction = { tool: spaceHeld.current ? "pan" : tool, points: [point], color, width };
    if (action.tool === "text" && !regionCapture) { startText(point); return; }
    if (action.tool === "text" || action.tool === "step") {
      if (action.tool === "text" && !text.trim()) {
        setStatus("Enter your text above, then click the image to place it.");
        return;
      }
      action.text = text.trim();
      if (action.tool === "text" && textBackground) action.background = true;
      action.number = restartSteps ? 1 : documentRef.current.nextStep;
      documentRef.current.commit(action);
      if (action.tool === "step") setRestartSteps(false);
      setRevision((value) => value + 1);
      return;
    }
    if (action.tool === "crop") setCrop(null);
    const stage = stageRef.current!;
    gestureRef.current = {
      id: event.pointerId,
      action,
      clientX: event.clientX,
      clientY: event.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
    };
    setDrawing(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    requestPaint();
  };
  const updateGesture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (gesture.action.tool === "pan") {
      const stage = stageRef.current!;
      stage.scrollLeft = gesture.scrollLeft - (event.clientX - gesture.clientX);
      stage.scrollTop = gesture.scrollTop - (event.clientY - gesture.clientY);
      return;
    }
    const point = pointFor(event);
    if (gesture.move) {
      gesture.action = translateAction(gesture.move.original, point.x - gesture.move.from.x, point.y - gesture.move.from.y);
      requestPaint();
      return;
    }
    const action = gesture.action;
    if (action.tool === "pen" || action.tool === "highlight") {
      const last = action.points[action.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < 0.5) return;
      action.points.push(point);
      if (action.points.length >= 4096)
        action.points = action.points.filter(
          (_, index) => index === 0 || index % 2 === 1,
        );
    } else action.points = [action.points[0], point];
    if (action.tool === "crop") {
      const rect=boundedRectangle(action.points[0],point,documentRef.current!.canvas.width,documentRef.current!.canvas.height);
      if(aspect>0){ const w=Math.min(rect.width,rect.height*aspect);rect.width=Math.max(1,Math.floor(w));rect.height=Math.max(1,Math.floor(w/aspect)); }
      setCrop(rect);
    }
    else requestPaint();
  };
  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    updateGesture(event);
    gestureRef.current = null;
    setDrawing(false);
    if (gesture.move) {
      const moved = gesture.action.points[0], from = gesture.move.original.points[0];
      if (Math.hypot(moved.x - from.x, moved.y - from.y) >= 0.5) setSelected(documentRef.current!.replace(gesture.move.index, gesture.action));
      else {
        documentRef.current!.previewWithout(null);
        if (gesture.move.edit) beginTextEdit(gesture.move.index);
      }
      setRevision((value) => value + 1);
    } else if (gesture.action.tool !== "crop" && gesture.action.tool !== "pan") {
      const first = gesture.action.points[0],
        last = gesture.action.points[gesture.action.points.length - 1];
      if (
        gesture.action.tool === "pen" ||
        gesture.action.tool === "highlight" ||
        Math.hypot(last.x - first.x, last.y - first.y) > 1
      ) {
        documentRef.current!.commit(gesture.action);
        setRevision((value) => value + 1);
      }
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    requestPaint();
  };
  const exportImage = async (action: ExportAction) => {
    commitText();
    if (!documentRef.current || busyRef.current || gestureRef.current || cropDrag.current || closePrompt) return;
    if (regionCapture && !crop) { setStatus("Select an area first."); return; }
    if (cropChanged && !quickCrop && action !== "pdf") {
      setStatus("Apply or cancel the crop before exporting.");
      return;
    }
    busyRef.current = true;
    setBusy(action);
    setError("");
    setStatus("");
    try {
      if (action === "copy" && regionCapture && crop && onCopySelection && !documentRef.current.hasEdits) {
        await onCopySelection(crop);
        return;
      }
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0)),
      );
      const png = await documentRef.current.exportPngAsync(quickCrop || action === "pdf" ? crop : null);
      if (action === "copy") {
        await onCopyResult(png);
        setStatus("Image copied.");
      } else {
        if (action === "pdf") {
          const saved = await invoke<Clip>("save_image_pdf", {dataBase64: png});
          if (regionCapture) await invoke("finish_region_capture", {id: regionCapture.id, clipId: saved.id});
        }
        else await onSave(png, clip?.id);
        closingRef.current = true;
        try { if (!quickCrop) await discardDraft(clip?.id); await finishClose(); }
        catch(e) { setStatus("Image saved to history."); setError("Image saved, but the editor could not finish closing: " + messageOf(e)); }
      }
    } catch (exportError) {
      setError(
        `${action === "copy" ? "Copy" : action === "pdf" ? "Save PDF" : "Save"} failed: ${messageOf(exportError)}`,
      );
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  // Record mode chooses an area with the crop frame; drawing tools and menus close.
  useEffect(() => {
    if (!recordActive) return;
    commitText();
    setTool("crop");
    setSelected(null);
    setMenu(null);
    setStatus("");
  }, [recordActive]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!clip) return null;
  const ready = !loading && !!image;
  const recordControls: RecordControls | undefined = record && {
    ...record,
    area: recordAreaPixels,
    starting,
    onStart: () => void startRecording(),
    onFullScreen: index => {
      const screen = regionCapture?.screens?.[index];
      if (!screen || busyRef.current || gestureRef.current || cropDrag.current) return;
      setCrop({...screen});
      setCropMode("adjust");
    },
    displays: regionCapture?.screens,
    main: regionCapture?.main,
    numbers: regionCapture?.numbers,
    onAllDisplays: record.allDisplays ? () => {
      const all = allDisplaysArea(regionCapture?.screens ?? []);
      if (!all || busyRef.current || gestureRef.current || cropDrag.current) return;
      setCrop(all);
      setCropMode("adjust");
    } : undefined,
  };
  const locked = !!busy || drawing;
  /** The right-click menu's rows, for the display it opened on. */
  const contextItems = (screen: number): RegionMenuItem[] => {
    const done = (action: () => void) => () => { setContextMenu(null); modalRef.current?.focus({preventScroll: true}); action(); };
    const items: RegionMenuItem[] = [];
    if (recordControls && regionCapture?.screens?.[screen]) {
      items.push({id: "display", label: recordActive ? "Record this display" : "Snip this display", icon: Monitor, disabled: !!busy, onSelect: done(() => recordControls.onFullScreen(screen))});
      items.push(recordActive
        ? {id: "mode", label: "Switch to Snip", icon: Scissors, disabled: !!busy || starting, onSelect: done(() => recordControls.onMode(false))}
        : {id: "mode", label: "Switch to Record", icon: Video, disabled: !!busy || recordControls.recording, onSelect: done(() => recordControls.onMode(true))});
    }
    items.push({id: "cancel", label: "Cancel capture", icon: X, shortcut: "Esc", disabled: !!busy, separatorBefore: items.length > 0,
      onSelect: () => {setContextMenu(null);cancelCropGesture();if(gestureRef.current)cancelGesture();void finishClose().catch(error=>setError(messageOf(error)));}});
    return items;
  };
  const changeCropMode = (next: CropMode) => {
    setCropMode(next);
    setCrop(next === "adjust" ? initialCrop(image!.width, image!.height, aspect) : null);
  };
  const changeAspect = (next: number) => {
    setAspect(next);
    if (crop) { const fitted = initialCrop(crop.width, crop.height, next); setCrop({...fitted, x: crop.x + fitted.x, y: crop.y + fitted.y}); }
  };
  const redo = () => { documentRef.current?.redo(); setSelected(null); setRevision(value => value + 1); };
  /** Applies a change to the selected annotation as one undoable step. */
  const editSelected = (change: (action: AnnotationAction) => AnnotationAction | null) => {
    const doc = documentRef.current, action = selected === null ? undefined : doc?.actionAt(selected);
    if (!doc || !action || selected === null || busyRef.current || gestureRef.current) return;
    setSelected(doc.replace(selected, change(action)));
    setRevision(value => value + 1);
  };
  const restyle = (change: Partial<TextEdit>, apply: (action: AnnotationAction) => AnnotationAction) => {
    const edit = textEditRef.current;
    if (edit) setTextEdit({...edit, ...change});
    else if (tool === "select") editSelected(apply);
  };
  const chooseColor = (value: string) => { setColor(value); restyle({color: value}, action => ({ ...action, color: value })); };
  const chooseWidth = (value: number) => { setWidth(value); restyle({width: value}, action => ({ ...action, width: value })); };
  const chooseBackground = (value: boolean) => {
    setTextBackground(value);
    restyle({background: value}, action => action.tool === "text" ? {...action, background: value || undefined} : action);
  };
  const selectedKind = tool === "select" && selected !== null ? documentRef.current?.actionAt(selected)?.tool ?? null : null;
  const zoomLabel = zoom === null ? "Fit" : `${Math.round(scale * 100)}%`;
  const canZoomIn = ready && !drawing && scale < maxZoom;
  const canZoomOut = ready && !drawing && zoom !== null && scale > fit + 0.001;
  const textFont = textEdit ? fontPx(textEdit.width) * scale : 0;
  const textPad = textEdit?.background ? Math.round(fontPx(textEdit.width) * 0.3) * scale : 0;
  const textLines = textEdit ? textEdit.value.split("\n") : [];
  return (
    <div
      className={`annotator${regionCapture ? " is-region" : ""}${crop ? " has-selection" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="annotator-title"
      tabIndex={-1}
      ref={modalRef}
      onContextMenu={event => {
        if (!regionCapture) return;
        event.preventDefault();
        const screen=captureScreen({x:event.clientX,y:event.clientY,width:1,height:1},captureScreens ?? []) ?? {x:0,y:0,...viewport};
        const index=Math.max(0,(captureScreens ?? []).indexOf(screen));
        // The menu is 240 × 136 at most; keep it whole on the display it opened on.
        setContextMenu({x:Math.max(screen.x+8,Math.min(event.clientX,screen.x+screen.width-248)),y:Math.max(screen.y+8,Math.min(event.clientY,screen.y+screen.height-144)),screen:index});
      }}
      onPointerDownCapture={event => {if (!(event.target as HTMLElement).closest("[data-region-context]")) setContextMenu(null);}}
    >
      {regionCapture && <h2 id="annotator-title" className="region-sr-only">Area capture</h2>}
      {regionCapture && contextMenu && <RegionContextMenu position={contextMenu} items={contextItems(contextMenu.screen)}
        onDismiss={() => {setContextMenu(null); modalRef.current?.focus({preventScroll: true});}}/>}
      {!regionCapture && <div className="annotator-controls">
      <AnnotatorHeader title={quickCrop ? "Quick edit" : "Edit image"} size={image ?? null} mode={mode} docked={docked}
        locked={locked} closeLocked={!!busy} onMode={next => void switchMode(next)} onClose={close}
        onMoveStart={docked && onMoveWindow && mode !== "fullscreen" ? event => { if (event.button === 0) void onMoveWindow().catch(e => setError(messageOf(e))); } : undefined}/>
      <QuickBar tool={tool} selectedKind={selectedKind} disabled={!ready || locked} busy={busy}
        exportDisabled={!ready || locked || (!quickCrop && cropChanged)}
        canUndo={!!documentRef.current?.canUndo} canRedo={!!documentRef.current?.canRedo}
        color={textEdit?.color ?? color} width={textEdit?.width ?? width} textBackground={textEdit?.background ?? textBackground}
        canRestartSteps={!restartSteps && (documentRef.current?.nextStep ?? 1) > 1} onRestartSteps={() => setRestartSteps(true)}
        menu={menu} zoomLabel={zoomLabel} canZoomIn={canZoomIn} canZoomOut={canZoomOut}
        onTool={selectTool} onUndo={undo} onRedo={redo} onExport={action => void exportImage(action)} onMenu={setMenu}
        onColor={chooseColor} onWidth={chooseWidth} onTextBackground={chooseBackground}
        onZoom={changeZoom} onZoomToggle={() => setZoom(zoom === null ? 1 : null)}/>
      </div>}
      <div
        className={`annotator-stage ${tool === "pan" ? "is-pan" : tool === "select" ? "is-select" : ""}${regionCapture && zoom === null ? " is-fixed" : ""}`}
        ref={stageRef}
        onScroll={() => {requestPaint(); if (regionCapture) updateRegionBounds();}}
      >
        {loading && (
          <p className="annotator-loading" role="status">
            Loading original image…
          </p>
        )}
        {!loading && !image && (
          <div className="annotator-load-error">
            <p>Image unavailable</p>
            <button onClick={() => setLoadAttempt((value) => value + 1)}>
              Try again
            </button>
          </div>
        )}
        <div
          className="annotator-canvas-container"
          ref={containerRef}
          style={{
            width: displayWidth,
            height: displayHeight,
            visibility: ready ? "visible" : "hidden",
          }}
        >
          <canvas
            ref={previewRef}
            style={{ width: previewWidth, height: previewHeight }}
            aria-label="Image annotation canvas"
            onPointerDown={pointerDown}
            onDoubleClick={event => {
              const doc = documentRef.current;
              if (!doc || tool !== "select" || regionCapture) return;
              const point = imagePoint(event.clientX, event.clientY, containerRef.current!.getBoundingClientRect(), doc.canvas.width, doc.canvas.height);
              const hit = doc.hitTest(point, 6 * doc.canvas.width / Math.max(1, displayWidth));
              if (hit !== null && doc.actionAt(hit)?.tool === "text") beginTextEdit(hit);
            }}
            onPointerMove={updateGesture}
            onPointerUp={pointerUp}
            onPointerCancel={() => {
              const wasCrop = gestureRef.current?.action.tool === "crop";
              cancelGesture();
              if (wasCrop) setCrop(null);
            }}
            onLostPointerCapture={() => {
              if (gestureRef.current) {
                const wasCrop = gestureRef.current.action.tool === "crop";
                cancelGesture();
                if (wasCrop) setCrop(null);
              }
            }}
          />
          {textEdit && image && (
            <textarea
              className="annotator-inline-text"
              aria-label={textEdit.index === null ? "New label text" : "Label text"}
              value={textEdit.value}
              maxLength={1000}
              spellCheck={false}
              rows={1}
              ref={element => { if (element && !element.dataset.ready) { element.dataset.ready = "1"; requestAnimationFrame(() => { element.focus(); element.setSelectionRange(element.value.length, element.value.length); }); } }}
              style={{
                left: textEdit.x * scale - textPad,
                top: textEdit.y * scale - textPad - textFont * 0.125,
                width: textWidth(textLines, `600 ${textFont}px "Segoe UI", sans-serif`, textFont) + textFont * 0.7 + textPad * 2,
                height: textLines.length * textFont * 1.25 + textPad * 2,
                padding: textPad,
                font: `600 ${textFont}px/1.25 "Segoe UI", sans-serif`,
                color: textEdit.background ? readableTextColor(textEdit.color) : textEdit.color,
                background: textEdit.background ? textEdit.color : "transparent",
                borderRadius: textPad,
                caretColor: textEdit.background ? readableTextColor(textEdit.color) : textEdit.color,
              }}
              onChange={event => setTextEdit({...textEdit, value: event.target.value})}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); commitText(); modalRef.current?.focus(); }
              }}
              onBlur={() => commitText()}
            />
          )}
          {image && (regionCapture || (tool === "crop" && crop)) && (
            <SelectionDim crop={crop} scale={scale} width={displayWidth} height={displayHeight}/>
          )}
          {(tool === "crop" || regionCapture) && crop && image && (
            <CropOverlay crop={crop} scale={scale} active={tool === "crop"} busy={!!busy} overlayRef={cropRef}
              onPointerDown={startCropGesture} onPointerMove={updateCropGesture}
              onPointerUp={finishCropGesture} onPointerCancel={cancelCropGesture}/>
          )}
        </div>
      </div>
      {regionCapture && <Loupe source={previewRef} area={containerRef} active={ready && tool === "crop" && !busy}/>}
      {regionCapture ? (error || status) && <EditorFeedback error={error} status={status} idle=""/> : (
        // The hint, crop bar and zoom sit in a bar under the image, never on top of it.
        <div className="annotator-foot">
          <EditorFeedback error={error} status={status}
            idle={textEdit ? "Type the label. Enter finishes, Shift+Enter adds a line, Esc or a click outside finishes too." : toolHint(tool, crop, quickCrop, restartSteps ? 1 : documentRef.current?.nextStep ?? 1)}/>
          {tool === "crop" && (
            <CropActions crop={crop} aspect={aspect} locked={locked} ready={ready} quickCrop={quickCrop} changed={cropChanged} mode={cropMode} onMode={changeCropMode}
              onAspect={changeAspect} onCancel={() => setCrop(null)} onApply={applyCrop}/>
          )}
          <ZoomPill label={zoomLabel} disabled={!ready || drawing} canZoomIn={canZoomIn} canZoomOut={canZoomOut}
            onZoom={changeZoom} onToggle={() => setZoom(zoom === null ? 1 : null)}/>
        </div>
      )}
      {closePrompt && <ClosePrompt promptRef={promptRef} onContinue={() => setClosePrompt(false)} onKeep={() => void keepDraft()}
        onDiscard={() => {closingRef.current=true;void discardDraft(clip?.id).then(finishClose).catch(e=>{closingRef.current=false;setError(messageOf(e));});}}/>}
      {regionCapture && <RegionToolbar selection={regionBounds} viewport={viewport} screens={captureScreens} tools={tools} tool={tool} onTool={selectTool}
        color={color} onColor={chooseColor} width={width} onWidth={chooseWidth} text={text} onText={setText}
        disabled={!ready || !!busy || drawing} canUndo={!!documentRef.current?.canUndo} canRedo={!!documentRef.current?.canRedo}
        onUndo={undo} onRedo={redo}
        onZoom={changeZoom} onFit={() => setZoom(null)} onExport={action => {void exportImage(action);}} onClose={close} record={recordControls}/>}
    </div>
  );
}
