export interface Logo3DWeather { rain?: 0 | 1 | 2 | 3; snow?: 0 | 1 | 2 | 3; wind?: 0 | 1 | 2 | 3 }
export interface Logo3DOptions {
  /** where the files of assets/ are served, with a slash at the end */ base?: string;
  /** true = dark ground. Leave out to follow <html data-theme>, then the system */ dark?: boolean;
  /** the page's own colour behind the logo, per ground */ back?: { dark?: string; light?: string };
  quality?: 'auto' | 'small' | 'large'; maxPixelRatio?: number;
  weather?: Logo3DWeather; /** false where the page draws its own rain and snow */ fall?: boolean;
  /** draw the rings behind the logo (only for a page without its own ripple) */ water?: boolean;
  /** a touch on the logo starts a ring, reported to onRipple */ touchRipple?: boolean; onRipple?: (u: number, v: number, strength: number) => void;
  /** false: no touch, mouse or keys */ interactive?: boolean; /** false: dragging beside the clothes does not turn the logo */ turn?: boolean;
  /** false: never give up on a slow device (tests without a GPU) */ fallback?: boolean;
  onStatus?: (s: 'loading' | 'live' | 'still' | 'gone') => void; onSay?: (code: 'pick' | 'home' | 'push', garment?: string) => void;
}
export interface Logo3DHandle {
  readonly status: '' | 'loading' | 'live' | 'still' | 'gone'; readonly live: boolean; readonly stats: { fps: number; pixelRatio: number; simMs: number };
  setGround(dark: boolean): void; setWeather(w: Logo3DWeather): void; emit(u: number, v: number, strength?: number): void; nudge(amount?: number): void;
  setWaveSpeed(across: number, up: number): void;
  freeze(on: boolean): void;
  pause(): void; resume(): void; destroy(): void;
}
export function mount(host: HTMLElement, options?: Logo3DOptions): Logo3DHandle;
