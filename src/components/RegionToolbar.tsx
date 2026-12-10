import {useEffect, useLayoutEffect, useRef, useState} from "react";
import type {KeyboardEvent as ReactKeyboardEvent} from "react";
import type {LucideIcon} from "lucide-react";
import {Copy, Save, FileDown, X, RotateCcw, Redo2, Ellipsis, ZoomIn, ZoomOut, Scissors, Video, Volume2, VolumeX, Mic, MicOff, Monitor, MousePointerClick, MousePointer2, ChevronDown} from "lucide-react";
import type {AnnotationTool} from "../annotation/document";
import type {Rectangle} from "../annotation/geometry";
import {regionToolbarLayout, captureScreen} from "../annotation/region-layout";
import {recordBarPosition, recordScreen, displayChoices, allDisplaysArea} from "../recording/area";

/** Record mode of the snip screen: choose an area, the sound, then Record. */
export interface RecordControls {
  active: boolean;
  onMode: (record: boolean) => void;
  /** A recording is already running: Record mode is unavailable. */
  recording: boolean;
  systemAudio: boolean;
  mic: boolean;
  /** Clicks and keys drawn into the video (shortcuts and special keys only). */
  input: boolean;
  onSound: (sound: {systemAudio: boolean; mic: boolean; input: boolean}) => void;
  /** The pixels that will be recorded, or null when the selection is too small. */
  area: Rectangle | null;
  starting: boolean;
  onStart: () => void;
  /** Selects the whole display (index into `screens`). */
  onFullScreen: (index: number) => void;
  /** The displays in frame pixels (their real sizes), for the Display menu. */
  displays?: readonly Rectangle[];
  /** The Windows main display's top-left corner in frame pixels. */
  main?: {x: number; y: number};
  /** Windows' number for each display, in `displays` order (0 when unknown). */
  numbers?: number[];
  /** Selects every display at once; absent where recording them together isn't available. */
  onAllDisplays?: () => void;
}
/** The Record bar's height, and the width it is placed with until it has measured itself. */
export const RECORD_BAR = {width: 560, height: 40};

interface Props {
  selection: Rectangle | null;
  viewport: {width: number; height: number};
  screens?: readonly Rectangle[];
  tools: readonly {id: AnnotationTool; label: string; icon: LucideIcon; key?: string}[];
  tool: AnnotationTool;
  onTool: (tool: AnnotationTool) => void;
  color: string;
  onColor: (color: string) => void;
  width: number;
  onWidth: (width: number) => void;
  text: string;
  onText: (text: string) => void;
  disabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onZoom: (direction: number) => void;
  onFit: () => void;
  onExport: (action: "copy" | "save" | "pdf") => void;
  onClose: () => void;
  record?: RecordControls;
}

function ModeSwitch({record}: {record: RecordControls}) {
  return <div className="region-mode" role="group" aria-label="Capture mode">
    <button aria-pressed={!record.active} title="Snip a picture" onClick={() => record.onMode(false)}><Scissors size={14} aria-hidden/>Snip</button>
    <button aria-pressed={record.active} disabled={record.recording && !record.active} title={record.recording ? "A recording is already running" : "Record a video"} onClick={() => record.onMode(true)}><Video size={14} aria-hidden/>Record</button>
  </div>;
}

function RecordBar({record, selection, screens, viewport, onClose}: {record: RecordControls; selection: Rectangle; screens: readonly Rectangle[]; viewport: {width: number; height: number}; onClose: () => void}) {
  const screen = recordScreen(selection, screens) ?? {x: 0, y: 0, ...viewport};
  // The bar is as wide as its contents (labels grow with text size). It measures itself before
  // the first paint, so it is placed once, without a jump.
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(RECORD_BAR.width);
  useLayoutEffect(() => { const measured = bar.current?.offsetWidth; if (measured && measured !== width) setWidth(measured); });
  const at = recordBarPosition(selection, {width, height: RECORD_BAR.height}, screen);
  const {area} = record;
  const sound = (change: Partial<{systemAudio: boolean; mic: boolean; input: boolean}>) => record.onSound({systemAudio: record.systemAudio, mic: record.mic, input: record.input, ...change});
  return <div ref={bar} className="region-record-bar" role="group" aria-label="Record" style={{left: at.x, top: at.y, height: RECORD_BAR.height}}>
    <ModeSwitch record={record}/>
    <span className="region-record-size" aria-live="polite">{area ? `${area.width} × ${area.height}` : "Too small"}</span>
    <span className="region-record-sep" aria-hidden/>
    <button className="region-record-toggle" aria-pressed={record.systemAudio} title={record.systemAudio ? "System sound is recorded" : "System sound is off"} onClick={() => sound({systemAudio: !record.systemAudio})}>{record.systemAudio ? <Volume2 size={15} aria-hidden/> : <VolumeX size={15} aria-hidden/>}Sound</button>
    <button className="region-record-toggle" aria-pressed={record.mic} title={record.mic ? "Your microphone is recorded" : "Microphone is off"} onClick={() => sound({mic: !record.mic})}>{record.mic ? <Mic size={15} aria-hidden/> : <MicOff size={15} aria-hidden/>}Mic</button>
    <button className="region-record-toggle" aria-pressed={record.input} title={record.input ? "Clicks and shortcuts are shown in the video (never typed text)" : "Show clicks and shortcuts in the video (never typed text)"} onClick={() => sound({input: !record.input})}>{record.input ? <MousePointerClick size={15} aria-hidden/> : <MousePointer2 size={15} aria-hidden/>}Clicks</button>
    <span className="region-record-sep" aria-hidden/>
    <button className="region-record-start" disabled={!area || record.starting || record.recording} title={area ? "Start recording (Enter)" : "Choose an area of at least 32 × 32 pixels"} aria-keyshortcuts="Enter" onClick={record.onStart}><span className="region-record-dot" aria-hidden/>{record.starting ? "Starting…" : "Start"}</button>
    <button className="region-record-close" aria-label="Close area capture" title="Cancel (Escape)" onClick={onClose}><X size={16}/></button>
  </div>;
}

/**
 * The Display menu of a Record prompt: every display, as Windows arranges them, then All
 * displays. The display a row names is outlined on screen while the row is pointed at or
 * focused. Keys: arrows, Home, End, 1–9, A, Enter; Escape or Tab closes it. Exported for tests.
 */
export function DisplayMenu({record, screens, here, shown, onShow, onClose}: {record: RecordControls; screens: readonly Rectangle[]; here: number; shown: number | "all"; onShow: (shown: number | "all") => void; onClose: (refocus: boolean) => void}) {
  const displays = record.displays?.length === screens.length ? record.displays : screens;
  const choices = displayChoices(displays, record.main, record.numbers);
  const all = record.onAllDisplays && screens.length > 1 ? allDisplaysArea(displays) : null;
  const setShown = onShow;
  const list = useRef<HTMLDivElement>(null);
  // preventScroll: focusing must never scroll the frozen desktop under the menu.
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-display="${here}"]`)?.focus({preventScroll: true}); }, [here]);
  const choose = (index: number | "all") => { onClose(false); if (index === "all") record.onAllDisplays?.(); else record.onFullScreen(index); };
  const rows = () => Array.from(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
  const keydown = (event: ReactKeyboardEvent) => {
    const items = rows(), at = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => { event.preventDefault(); items[(to + items.length) % items.length]?.focus({preventScroll: true}); };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true); }
    else if (event.key === "Tab") { event.preventDefault(); onClose(true); }
    else if (/^[1-9]$/.test(event.key)) { const choice = choices.find(each => each.number === Number(event.key)); if (choice) { event.preventDefault(); choose(choice.index); } }
    else if (event.key.toLowerCase() === "a" && all) { event.preventDefault(); choose("all"); }
    // Enter and Space press the focused row; the snip screen must not start a recording.
    else if (event.key === "Enter") event.stopPropagation();
  };
  // The small map: the displays' real arrangement, scaled into 200 × 72.
  const box = allDisplaysArea(displays)!;
  const fit = Math.min(200 / box.width, 72 / box.height);
  return <div ref={list} className="region-display-menu" data-region-popover role="menu" aria-label={record.active ? "Record a display" : "Snip a display"} onKeyDown={keydown}>
      <div className="region-display-map" aria-hidden style={{width: Math.round(box.width * fit), height: Math.round(box.height * fit)}}>
        {choices.map(choice => { const each = displays[choice.index]; return <span key={choice.index} data-shown={shown === choice.index || shown === "all" || undefined} data-here={choice.index === here || undefined} style={{left: (each.x - box.x) * fit, top: (each.y - box.y) * fit, width: each.width * fit, height: each.height * fit}} onPointerEnter={() => setShown(choice.index)} onClick={() => choose(choice.index)}>{choice.number}</span>; })}
      </div>
      {choices.map(choice => <button key={choice.index} role="menuitem" data-display={choice.index} aria-keyshortcuts={String(choice.number)} onFocus={() => setShown(choice.index)} onPointerEnter={() => setShown(choice.index)} onClick={() => choose(choice.index)}>
        <span className="region-display-number" aria-hidden>{choice.number}</span>
        <span className="region-display-name">{choice.name}{choice.index === here && <span className="region-display-here"> · this display</span>}</span>
        <span className="region-display-size">{choice.width} × {choice.height}</span>
      </button>)}
      {all && <>
        <span className="region-display-sep" role="separator"/>
        <button role="menuitem" data-display="all" aria-keyshortcuts="A" onFocus={() => setShown("all")} onPointerEnter={() => setShown("all")} onClick={() => choose("all")}>
          <span className="region-display-number" aria-hidden>A</span>
          <span className="region-display-name">All displays</span>
          <span className="region-display-size">{Math.round(all.width)} × {Math.round(all.height)}</span>
        </button>
      </>}
    </div>;
}

/**
 * The bar at the top of each display before an area is chosen, in Snip and Record mode alike:
 * Snip | Record, what to do, Full screen and Display (every display, as a menu), and Close.
 */
function CapturePrompt({record, screens, index, onClose}: {record?: RecordControls; screens: readonly Rectangle[]; index: number; onClose: () => void}) {
  const [menu, setMenu] = useState(false);
  const [shown, setShown] = useState<number | "all">(index);
  const button = useRef<HTMLButtonElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const each = screens[index];
  useEffect(() => {
    if (!menu) return;
    // A press outside closes the menu and is used up, as in Windows menus: it doesn't also
    // start dragging an area on the frozen screen.
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || prompt.current?.contains(event.target)) return;
      event.preventDefault(); event.stopPropagation(); setMenu(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [menu]);
  const recording = !!record?.active;
  // The outline sits outside the prompt: the prompt is moved with a transform, which would make
  // a fixed outline inside it relative to the prompt instead of the screen.
  const outline = menu ? (shown === "all" ? allDisplaysArea(screens) : screens[shown]) : null;
  return <>{outline && <div className="region-display-outline" aria-hidden style={{left: outline.x, top: outline.y, width: outline.width, height: outline.height}}/>}<div ref={prompt} className="region-prompt" role="group" aria-label="Area capture" style={{left: each.x + each.width / 2, top: each.y + 12, maxWidth: Math.max(160, each.width - 16)}}>
    {record && <><ModeSwitch record={record}/><span className="region-prompt-sep" aria-hidden/></>}
    {/* A narrow display keeps the buttons whole and drops the hint rather than cut it. */}
    {each.width >= 600 && <span className="region-prompt-hint">{recording ? "Drag to choose what to record" : "Drag to choose an area"}</span>}
    {record && <>
      {each.width >= 600 && <span className="region-prompt-sep" aria-hidden/>}
      <button className="region-prompt-action" title={recording ? "Record this whole display" : "Snip this whole display"} onClick={() => record.onFullScreen(index)}><Monitor size={15} aria-hidden/>Full screen</button>
      {screens.length > 1 && <button ref={button} className="region-prompt-action" aria-haspopup="menu" aria-expanded={menu} title={recording ? "Choose a display to record" : "Choose a display to snip"} onClick={() => setMenu(open => !open)}>Display<ChevronDown size={14} aria-hidden className="region-prompt-chevron"/></button>}
    </>}
    {(record || each.width >= 600) && <span className="region-prompt-sep" aria-hidden/>}
    <button className="region-prompt-close" aria-label="Close area capture" title="Cancel (Escape)" onClick={onClose}><X size={16}/></button>
    {menu && record && <DisplayMenu record={record} screens={screens} here={index} shown={shown} onShow={setShown} onClose={refocus => { setMenu(false); setShown(index); if (refocus) button.current?.focus({preventScroll: true}); }}/>}
  </div></>;
}
const primary = new Set(["crop", "pen", "line", "arrow", "rect", "highlight", "text"]);
const colors = [{value:"#ef4444",name:"Red"},{value:"#f59e0b",name:"Amber"},{value:"#22c55e",name:"Green"},{value:"#3b82f6",name:"Blue"},{value:"#ffffff",name:"White"}];
export function RegionToolbar(props: Props) {
  const [open, setOpen] = useState<"color" | "more" | "text" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
    };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  }, []);
  useEffect(() => {if (open === "text") textInput.current?.focus();}, [open]);
  // A tool shortcut can choose Text without a click; open its input the same way.
  useEffect(() => {if (props.tool === "text") setOpen("text");}, [props.tool]);
  const toggle = (value: typeof open, button: HTMLButtonElement) => {trigger.current = button; setOpen(current => current === value ? null : value);};
  const selectTool = (tool: AnnotationTool) => {props.onTool(tool); setOpen(tool === "text" ? "text" : null);};
  const screen=captureScreen(props.selection,props.screens ?? []);
  const {record} = props;
  if (!props.selection) {
    // Every display gets its own prompt, in Snip and Record mode, so it is in view wherever
    // the snip started and any display can be taken whole.
    const screens = props.screens?.length ? props.screens : [{x: 0, y: 0, ...props.viewport}];
    return <>{screens.map((_each, index) => <CapturePrompt key={index} record={record} screens={screens} index={index} onClose={props.onClose}/>)}</>;
  }
  if (record?.active) return <RecordBar record={record} selection={props.selection} screens={props.screens ?? []} viewport={props.viewport} onClose={props.onClose}/>;
  const layout = regionToolbarLayout(props.selection, props.viewport,screen);
  const toolButton = ({id, label, icon: Icon, key}: Props["tools"][number]) => <button key={id} aria-label={label} title={key ? `${label} (${key})` : label} aria-keyshortcuts={key} aria-pressed={props.tool === id} disabled={props.disabled} onClick={event => {trigger.current = event.currentTarget;selectTool(id);}}><Icon size={17}/></button>;
  return <div ref={root} className="region-toolbar">
    <div className="region-tool-strip" role="group" aria-label="Capture tools" style={{left:layout.tools.x,top:layout.tools.y,width:layout.tools.width,maxHeight:layout.tools.height}}>
      {props.tools.filter(tool => primary.has(tool.id)).map(toolButton)}
      <button aria-label="Color and stroke" title="Color and stroke" aria-expanded={open === "color"} disabled={props.disabled} onClick={event => toggle("color", event.currentTarget)}><span className="region-color" style={{backgroundColor:props.color}}/></button>
      <button aria-label="More tools" title="More tools and zoom" aria-expanded={open === "more"} disabled={props.disabled} onClick={event => toggle("more", event.currentTarget)}><Ellipsis size={18}/></button>
    </div>
    <div className="region-action-strip" role="group" aria-label="Capture actions" style={{left:layout.actions.x,top:layout.actions.y,width:layout.actions.width}}>
      <button aria-label="Undo last edit" title="Undo (Ctrl+Z)" disabled={props.disabled || !props.canUndo} onClick={props.onUndo}><RotateCcw size={16}/></button>
      <button aria-label="Redo last edit" title="Redo (Ctrl+Shift+Z)" disabled={props.disabled || !props.canRedo} onClick={props.onRedo}><Redo2 size={16}/></button>
      <button aria-label="Copy image" title="Copy image (Ctrl+C)" disabled={props.disabled} onClick={() => props.onExport("copy")}><Copy size={16}/></button>
      <button aria-label="Save image" title="Save image (Ctrl+S)" disabled={props.disabled} onClick={() => props.onExport("save")}><Save size={16}/></button>
      <button aria-label="Save PDF" title="Save PDF (Ctrl+P)" disabled={props.disabled} onClick={() => props.onExport("pdf")}><FileDown size={16}/></button>
      <button aria-label="Close area capture" title="Cancel (Escape)" disabled={props.disabled} onClick={props.onClose}><X size={17}/></button>
    </div>
    {open && <div className="region-tool-popover" data-region-popover role="group" aria-label={open === "text" ? "Text annotation" : open === "color" ? "Color and stroke" : "More capture tools"} style={{left:layout.popover.x,top:layout.popover.y}} onKeyDown={event => {
      if (event.key === "Escape") {event.preventDefault();event.stopPropagation();setOpen(null);trigger.current?.focus();}
    }}>
      {open === "text" ? <input ref={textInput} aria-label="Annotation text" value={props.text} maxLength={1000} placeholder="Type, then click the image" onChange={event => props.onText(event.target.value)} disabled={props.disabled}/>
      : open === "color" ? <><div className="region-color-options">{colors.map(color => <button key={color.value} aria-label={`${color.name} annotation color`} aria-pressed={props.color === color.value} onClick={() => props.onColor(color.value)}><span className="region-color" style={{backgroundColor:color.value}}/></button>)}<input type="color" className="region-custom-color" aria-label="Custom annotation color" title="Custom color" value={props.color} onChange={event => props.onColor(event.target.value)}/></div><label>Stroke <select value={props.width} onChange={event => props.onWidth(Number(event.target.value))}><option value={2}>Thin</option><option value={4}>Medium</option><option value={8}>Thick</option><option value={16}>Bold</option></select></label></>
      : <><div className="region-extra-tools">{props.tools.filter(tool => !primary.has(tool.id)).map(tool => <button key={tool.id} aria-pressed={props.tool === tool.id} title={tool.key ? `${tool.label} (${tool.key})` : tool.label} aria-keyshortcuts={tool.key} onClick={() => selectTool(tool.id)}><tool.icon size={16}/>{tool.label}</button>)}</div><div className="region-extra-zoom"><button aria-label="Zoom out" onClick={() => props.onZoom(-1)}><ZoomOut size={16}/></button><button onClick={props.onFit}>Fit</button><button aria-label="Zoom in" onClick={() => props.onZoom(1)}><ZoomIn size={16}/></button></div></>}
    </div>}
  </div>;
}
