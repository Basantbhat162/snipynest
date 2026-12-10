export type ClipType = "text" | "image" | "link" | "code" | "file" | "video";

export interface Clip {
  id: string;
  hash: string;
  clip_type: ClipType;
  text_content?: string;
  char_count: number;
  byte_size: number;
  dimensions?: string;
  source_app?: string;
  source_title?: string;
  created_at: string;
  is_pinned: boolean;
  is_deleted: boolean;
  deleted_at?: string;
  thumbnail?: string; // Base64 data URL
  file_path?: string; // Absolute on-disk path for images/files; a recording's own file
  /** A recording's length. */
  duration_ms?: number;
}

export interface ClipFilter {
  search?: string;
  clip_type?: string;
  pinned_only?: boolean;
  trash_only?: boolean;
  limit?: number;
  offset?: number;
}

export interface StorageStats {
  total_clips: number;
  /** Text, code and links. */
  text_clips: number;
  link_clips?: number;
  image_clips: number;
  file_clips: number;
  video_clips?: number;
  pinned_clips: number;
  trash_clips: number;
  total_bytes: number;
}

export type PasteKeys = "ctrl-v" | "ctrl-shift-v" | "shift-insert" | "alt-v";
export interface PasteOverride { app: string; text: PasteKeys; image: PasteKeys; }

export interface Preferences {
  excludeTaskbar?: boolean;
  singleKeyEnabled?: boolean;
  singleKeyResume?: boolean;
  singleKeyBindings?: {key:string; action:"snip"|"snapshot"|"history"|"record"}[];
  capturePaused: boolean;
  trashRetentionDays: number;
  startAtLogin: boolean;
  snipShortcut?: string;
  quickCaptureShortcut?: string;
  quickClipboardShortcut?: string;
  replaceWinV?: boolean;
  historyShortcut?: string;
  padMode?: "arrival" | "always" | "off";
  padPrivacy?: boolean;
  hideDuringDrag?: boolean;
  captureSound?: boolean;
  soundVolume?: number;
  padHideSeconds?: number;
  padOnHistoryClose?: boolean;
  saveWindowTitles?: boolean;
  ignoredApps?: string[];
  ignoredTitleWords?: string[];
  secretAllowedApps?: string[];
  terminalImages?: "alt-v" | "path";
  pasteOverrides?: PasteOverride[];
  libraryLayout?: "panel" | "window";
  panelSide?: "right" | "left";
  panelKeepOpen?: boolean;
  panelPushAside?: boolean;
  panelWidth?: number;
  /** Starts and stops a screen recording; empty when unset. */
  recordShortcut?: string;
  recordFps?: 30 | 60;
  recordQuality?: "standard" | "high";
  /** Empty means Videos\SnipyNest. */
  recordFolder?: string;
  recordCountdown?: boolean;
  recordSystemAudio?: boolean;
  recordMic?: boolean;
  /** Clicks and keys in recordings: shortcuts and special keys only, never typed text. */
  recordInput?: boolean;
  recordOpenEditor?: boolean;
  recordWatchDownloads?: boolean;
}
