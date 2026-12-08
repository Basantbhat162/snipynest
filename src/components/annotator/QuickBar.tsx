import { Check, Copy, Ellipsis, FileDown, ListRestart, Redo2, Save, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import type { AnnotationTool } from "../../annotation/document";
import { barGroups, barTools, moreTools, palette, strokes, toolInfo, type ExportAction } from "./model";

export type EditorMenu = { kind: "more" | "style"; left: number } | null;

interface Props {
  tool: AnnotationTool;
  /** The kind of the selected mark, when the Select tool has one: styles apply to it. */
  selectedKind: AnnotationTool | null;
  /** Tools are unavailable while loading, exporting or drawing. */
  disabled: boolean;
  busy: ExportAction | null;
  /** Copy and Save wait for a pending crop to be applied or cancelled. */
  exportDisabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  color: string;
  width: number;
  textBackground: boolean;
  canRestartSteps: boolean;
  menu: EditorMenu;
  zoomLabel: string;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onTool: (tool: AnnotationTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: (action: ExportAction) => void;
  onMenu: (menu: EditorMenu) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onTextBackground: (value: boolean) => void;
  onRestartSteps: () => void;
  onZoom: (direction: number) => void;
  onZoomToggle: () => void;
}

/** Up, Down, Home and End move between the items of an open menu or popover. */
function menuKeys(event: ReactKeyboardEvent<HTMLElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const go = (index: number) => { event.preventDefault(); items[(index + items.length) % items.length]?.focus(); };
  if (event.key === "ArrowDown") go(at + 1);
  else if (event.key === "ArrowUp") go(at - 1);
  else if (event.key === "Home") go(0);
  else if (event.key === "End") go(items.length - 1);
}

const anchor = (event: ReactMouseEvent<HTMLElement>) => event.currentTarget.offsetLeft;

/** Quick edit's single toolbar: tools, colour and size, undo, Copy, Save and More. */
export function QuickBar(props: Props) {
  const { tool, disabled, busy, menu } = props;
  const extra = barTools.includes(tool) ? null : tool;
  const shown = extra ? [...barTools, extra] : barTools;
  const styled = props.selectedKind ?? tool;
  const toolButton = (id: AnnotationTool) => {
    const { label, icon: Icon, key } = toolInfo(id);
    return (
      <button key={id} className="annotator-tool" aria-pressed={tool === id} disabled={disabled} title={`${label} (${key})`} aria-keyshortcuts={key} onClick={() => props.onTool(id)}>
        <Icon size={17} />
        <span className="annotator-sr">{label}</span>
      </button>
    );
  };
  return (
    <div className="annotator-bar" role="toolbar" aria-label="Edit tools">
      {shown.flatMap(id => barGroups.includes(id) || id === extra ? [<span key={`sep-${id}`} className="annotator-sep" aria-hidden="true" />, toolButton(id)] : [toolButton(id)])}
      <span className="annotator-sep" aria-hidden="true" />
      <button className="annotator-swatch" data-menu-toggle="style" aria-haspopup="dialog" aria-expanded={menu?.kind === "style"} aria-label="Colour and size" title="Colour and size"
        disabled={disabled} style={{ ["--swatch" as string]: props.color }} onClick={event => props.onMenu(menu?.kind === "style" ? null : { kind: "style", left: anchor(event) })}>
        <span aria-hidden="true" />
      </button>
      <span className="annotator-sep" aria-hidden="true" />
      <button aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!props.canUndo || disabled} onClick={props.onUndo}><Undo2 size={17} /></button>
      <button aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!props.canRedo || disabled} onClick={props.onRedo}><Redo2 size={17} /></button>
      <span className="annotator-grow" />
      <button className="is-primary annotator-text-button" onClick={() => props.onExport("copy")} disabled={props.exportDisabled} title="Copy the image (Ctrl+C)">
        <Copy size={15} />
        {busy === "copy" ? "Copying…" : "Copy"}
      </button>
      <button className="annotator-text-button" onClick={() => props.onExport("save")} disabled={props.exportDisabled} title="Save as a new image in the Library (Ctrl+S)">
        <Save size={15} />
        {busy === "save" ? "Saving…" : "Save"}
      </button>
      <button data-menu-toggle="more" aria-haspopup="menu" aria-expanded={menu?.kind === "more"} aria-label="More tools and options" title="More"
        onClick={event => props.onMenu(menu?.kind === "more" ? null : { kind: "more", left: anchor(event) })}>
        <Ellipsis size={17} />
      </button>

      {menu?.kind === "more" && (
        <div className="annotator-menu" role="menu" aria-label="More tools and options" data-editor-menu onKeyDown={menuKeys}>
          {moreTools.map(id => {
            const { label, icon: Icon, key } = toolInfo(id);
            return (
              <button key={id} role="menuitemradio" aria-checked={tool === id} aria-pressed={tool === id} disabled={disabled} title={`${label} (${key})`} aria-keyshortcuts={key}
                onClick={() => { props.onMenu(null); props.onTool(id); }}>
                <Icon size={16} />
                <span>{label}</span>
                <kbd>{key}</kbd>
              </button>
            );
          })}
          <hr />
          <button role="menuitem" disabled={!props.canZoomIn} onClick={() => props.onZoom(1)}><ZoomIn size={16} /><span>Zoom in</span><kbd>Ctrl++</kbd></button>
          <button role="menuitem" disabled={!props.canZoomOut} onClick={() => props.onZoom(-1)}><ZoomOut size={16} /><span>Zoom out</span><kbd>Ctrl+−</kbd></button>
          <button role="menuitem" onClick={() => { props.onMenu(null); props.onZoomToggle(); }}><span className="annotator-menu-pad" /><span>{props.zoomLabel === "Fit" ? "Actual size (100%)" : "Fit to window"}</span><kbd>{props.zoomLabel === "Fit" ? "Ctrl+1" : "Ctrl+0"}</kbd></button>
          <hr />
          <button role="menuitem" disabled={!!busy} onClick={() => { props.onMenu(null); props.onExport("pdf"); }} title="Save the selected area as a PDF in the Library (Ctrl+P)">
            <FileDown size={16} />
            <span>{busy === "pdf" ? "Creating PDF…" : "Save PDF"}</span>
            <kbd>Ctrl+P</kbd>
          </button>
        </div>
      )}

      {menu?.kind === "style" && (
        <div className="annotator-pop" role="dialog" aria-label="Colour and size" data-editor-menu style={{ left: Math.max(8, menu.left - 12) }} onKeyDown={menuKeys}>
          {styled === "crop" || styled === "pan" || styled === "redact" ? (
            <p className="annotator-pop-note">{styled === "redact" ? "Redact always draws a solid black block." : "Pick a drawing tool, or select a mark, to choose its colour and size."}</p>
          ) : <>
            {styled !== "pixelate" && (
              <div className="annotator-pop-row" role="group" aria-label="Annotation color">
                <span className="annotator-pop-label">Colour</span>
                {palette.map(item => (
                  <button key={item.color} className="annotator-dot" aria-label={`${item.label} annotation color`} title={item.label} aria-pressed={props.color === item.color}
                    style={{ ["--swatch" as string]: item.color }} onClick={() => props.onColor(item.color)}>
                    {props.color === item.color && <Check size={12} />}
                  </button>
                ))}
                <input type="color" className="annotator-custom-color" aria-label="Custom annotation color" title="Custom colour" value={props.color} onChange={event => props.onColor(event.target.value)} />
              </div>
            )}
            <div className="annotator-pop-row" role="group" aria-label={styled === "text" ? "Text size" : styled === "pixelate" ? "Block size" : "Line width"}>
              <span className="annotator-pop-label">{styled === "text" ? "Text" : styled === "pixelate" ? "Blocks" : "Size"}</span>
              <span className="annotator-seg">
                {strokes.map(stroke => (
                  <button key={stroke.width} aria-label={stroke.label} title={stroke.label} aria-pressed={props.width === stroke.width} onClick={() => props.onWidth(stroke.width)}>
                    {styled === "text" ? <span className="annotator-a" style={{ fontSize: 9 + stroke.width / 2 }}>A</span> : <i style={{ height: Math.min(8, stroke.width / 2 + 1) }} />}
                  </button>
                ))}
              </span>
            </div>
            {styled === "text" && (
              <div className="annotator-pop-row">
                <span className="annotator-pop-label">Label</span>
                <button className="annotator-toggle" aria-pressed={props.textBackground} onClick={() => props.onTextBackground(!props.textBackground)}>
                  {props.textBackground && <Check size={13} />}Filled background
                </button>
              </div>
            )}
            {styled === "step" && (
              <div className="annotator-pop-row">
                <span className="annotator-pop-label">Numbers</span>
                <button className="annotator-toggle" disabled={!props.canRestartSteps} onClick={props.onRestartSteps}><ListRestart size={14} />Restart at 1</button>
              </div>
            )}
          </>}
        </div>
      )}
    </div>
  );
}
