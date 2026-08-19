/**
 * dither-flow — a 1-bit dithered flow field.
 *
 * Sim: a low-res density field advected along curl noise (ping-pong FBOs).
 * Splats inject density (from your pointer, or an autonomous walker);
 * density decays and drifts.
 * Render: a full-res pass quantizes the field through an 8x8 Bayer matrix
 * at a chunky cell size — pure ink pixels on transparency, no grays.
 *
 * Optional mask: draw anything white into a canvas (text, shapes, logos) and
 * the field will interact with it — smoke crossing a masked pixel knocks it
 * to paper ("pass"), erodes it into the flow ("erode"), or ignores it ("over").
 *
 * Optional hidden image: the field becomes a window that reveals it, either
 * as a 1-bit halftone ("halftone") or in full color ("color").
 *
 * Raw WebGL2. No dependencies. MIT.
 * Extracted from the hero of https://caleblemos.com
 */
export type FieldVariant = "pass" | "erode" | "over";
export type RevealMode = "ink" | "halftone" | "color";
export type AutoFlow = "off" | "on" | "idle";
export interface DitherFlowOptions {
    /** Ink color — hex string or [r,g,b] in 0..1. Default #121110. */
    ink?: string | [number, number, number];
    /** Paper color used where the field knocks masked pixels out. Default #faf9f4. */
    paper?: string | [number, number, number];
    /** Dither cell size in device pixels. Default 2. */
    cell?: number;
    /** Density kept per frame (higher = longer trails). Default 0.962. */
    decay?: number;
    /** Advection speed. Default 1.0. */
    flowSpeed?: number;
    /** Swirl frequency of the curl-noise field. Default 4.2. */
    noiseScale?: number;
    /** Constant rise (+) or sink (-). Default 0.06. */
    drift?: number;
    /** Pointer ink radius, as a fraction of canvas height. Default 0.075. */
    splatRadius?: number;
    /** Pointer ink amount. Default 0.85. */
    splatStrength?: number;
    /** How the field meets the mask. Default "pass". */
    variant?: FieldVariant;
    /** What the field shows. Default "ink" (no image needed). */
    reveal?: RevealMode;
    /** Luminance contrast applied to the hidden image. Default 1.6. */
    imageContrast?: number;
    /**
     * Autonomous walker that stirs the field without a pointer.
     * "on": from the first frame. "idle": desktop-style — only after the user
     * has interacted once and then left it alone for ~2.6s. Default "off".
     */
    autoFlow?: AutoFlow;
    /** Cap the frame rate (e.g. 30 on mobile). 0 = uncapped. Default 0. */
    maxFps?: number;
    /** Device pixel ratio. Default: window.devicePixelRatio capped at 2. */
    dpr?: number;
    /** Track the canvas size with a ResizeObserver. Default true. */
    autoResize?: boolean;
    /** Pause when the tab is hidden. Default true. */
    autoPause?: boolean;
    /** Debug: tint the mask red so you can check alignment. Default false. */
    debugMask?: boolean;
    powerPreference?: WebGLPowerPreference;
}
export declare class DitherFlow {
    private canvas;
    private gl;
    private simProg;
    private renderProg;
    private uni;
    private texA;
    private texB;
    private fboA;
    private fboB;
    private maskTex;
    private imageTex;
    private hasImage;
    private imgAspect;
    private halfFloat;
    private opts;
    private ink;
    private paper;
    private dprValue;
    private simW;
    private simH;
    private cssW;
    private cssH;
    private aspect;
    private pending;
    private splatArr;
    private lastP;
    private lastPointerTs;
    private interacted;
    private gravity;
    private running;
    private raf;
    private t0;
    private lastFrame;
    private minFrameMs;
    private started;
    private destroyed;
    private wasRunning;
    private ro;
    private unbinders;
    /** True when the current browser can run the field. */
    static isSupported(): boolean;
    constructor(canvas: HTMLCanvasElement, options?: DitherFlowOptions);
    /** Update any tunable option live. */
    set(options: DitherFlowOptions): void;
    start(): void;
    stop(): void;
    private setRunning;
    resize(cssW: number, cssH: number): void;
    /**
     * Feed a pointer position in CSS pixels relative to the canvas box.
     * Movement speed shapes the ink; call pointerEnd() on leave.
     */
    pointer(x: number, y: number): void;
    pointerEnd(): void;
    /** Wire pointermove/pointerleave on an element (default: the canvas). Returns an unbind fn. */
    bindPointer(el?: HTMLElement): () => void;
    /** Inject a single splat at CSS-pixel coordinates. */
    splat(x: number, y: number, radius?: number, strength?: number): void;
    /**
     * Bias the whole flow in a direction, x/y in -1..1 (screen space, y down).
     * Feed device tilt here and the ink slides down the slope of the phone.
     */
    setGravity(x: number, y: number): void;
    /**
     * Upload the mask: anything white in this canvas participates in the field
     * (see `variant`). Repaint and re-set whenever your layout changes.
     */
    setMask(source: HTMLCanvasElement): void;
    clearMask(): void;
    /**
     * Upload the hidden image the field reveals (with reveal: "halftone" or
     * "color"). Swap while the field is quiet (see idleMs) — a swap behind an
     * intact surface is invisible.
     */
    setImage(source: TexImageSource & {
        width: number;
        height: number;
    }): void;
    /** Convenience: fetch + decode an image, then setImage. */
    loadImage(url: string): Promise<void>;
    /** ms since the last real pointer interaction (the walker doesn't count). */
    idleMs(): number;
    destroy(): void;
    private makeTex;
    private allocSimTex;
    private buildSim;
    private u;
    private variantIndex;
    private tick;
}
