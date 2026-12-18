import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { ComboPluginConfig } from './config';
import { createPseudoElementDecoration, createStickyScrollDecoration, getMeterTop, objectToCssString, replaceDecoration } from './editor-decorations';

export type EditorComboMeterConfig = Pick<ComboPluginConfig, "enableComboCounter" | "enableComboTimer" | "comboCounterSize" | "comboCounterThreshold">;

/**
 * Shows the combo counter and timer in the top right corner of the editor.
 *
 * The meter is drawn as an animated SVG image. It is rendered once per keystroke (or when the editor scrolls),
 * and the image animates the timer and the counter by itself, instead of the extension recreating decorations
 * on every animation frame.
 */
export class EditorComboMeter implements Plugin<EditorComboMeterConfig> {

    private disposables: vscode.Disposable[] = [];
    private config: EditorComboMeterConfig | undefined;
    private decoration: vscode.TextEditorDecorationType | undefined;
    private renderedEditor: vscode.TextEditor | undefined;
    private renderedRange: vscode.Range | undefined;

    private combo = 0;
    private isPowermodeActive = false;
    private initialPowermodeCombo = 0;

    private timerDurationInMilliseconds = 0;
    private timerExpirationTimestampInMilliseconds = 0;

    constructor() {
        this.disposables.push(createStickyScrollDecoration());
        this.disposables.push(vscode.window.onDidChangeTextEditorVisibleRanges(e => {
            if (e.textEditor === this.renderedEditor) {
                this.render(e.textEditor, false);
            }
        }));
    }

    private get enabled(): boolean {
        return !!(this.config?.enableComboCounter || this.config?.enableComboTimer);
    }

    public dispose = () => {
        this.removeDecorations();
        for (const disposable of this.disposables.splice(0)) {
            disposable.dispose();
        }
    }

    public onPowermodeStart = (combo: number) => {
        this.isPowermodeActive = true;
        this.initialPowermodeCombo = combo;
    }

    public onPowermodeStop = (finalCombo: number) => {
        this.isPowermodeActive = false;
        this.initialPowermodeCombo = 0;
    }

    public onComboStop = (finalCombo: number) => {
        this.combo = 0;
        this.removeDecorations();
    }

    public onDidChangeTextDocument = (data: PowermodeChangeTextDocumentEventData, event: vscode.TextDocumentChangeEvent) => {
        this.combo = data.currentCombo;
        this.timerDurationInMilliseconds = data.comboTimeout * 1000;
        this.timerExpirationTimestampInMilliseconds = Date.now() + this.timerDurationInMilliseconds;
        this.isPowermodeActive = data.isPowermodeActive;
        this.render(data.activeEditor, true);
    }

    public onDidChangeConfiguration = (config: ComboPluginConfig) => {
        const oldConfig = this.config;
        this.config = config;

        if (
            config.enableComboCounter !== oldConfig?.enableComboCounter ||
            config.enableComboTimer !== oldConfig?.enableComboTimer ||
            config.comboCounterSize !== oldConfig?.comboCounterSize
        ) {
            this.removeDecorations();
        }
    }

    private removeDecorations = () => {
        this.decoration?.dispose();
        this.decoration = undefined;
        this.renderedEditor = undefined;
        this.renderedRange = undefined;
    }

    /**
     * @param isNewKeystroke Whether to replay the counter's "pop" animation. Otherwise the meter is only moved,
     * e.g. because the editor scrolled, and the timer continues from where it is.
     */
    private render = (editor: vscode.TextEditor, isNewKeystroke: boolean) => {
        const config = this.config;
        if (!config || !this.enabled) {
            return;
        }

        const firstVisibleRange = editor.visibleRanges.find(range => !range.isEmpty);
        const timeLeft = this.timerExpirationTimestampInMilliseconds - Date.now();
        const showTimer = config.enableComboTimer && this.timerDurationInMilliseconds > 0 && timeLeft > 0;
        const showCounter = config.enableComboCounter;

        if (!firstVisibleRange || this.combo < Math.max(1, config.comboCounterThreshold) || (!showTimer && !showCounter)) {
            this.removeDecorations();
            return;
        }

        const range = new vscode.Range(firstVisibleRange.start, firstVisibleRange.start);
        if (!isNewKeystroke && editor === this.renderedEditor && this.renderedRange && range.isEqual(this.renderedRange)) {
            return;
        }

        // Because the size and color do not start to change until Power Mode starts, the raw combo can't be used to calculate them
        // or else there would be a large jump when Power Mode starts, so use the combo relative to the one at which Power Mode started.
        const powermodeCombo = this.isPowermodeActive ? this.combo - this.initialPowermodeCombo : 0;
        const options: ComboMeterImageOptions = {
            counter: showCounter ? `${this.combo}×` : undefined,
            timer: showTimer ? { timeLeft, duration: this.timerDurationInMilliseconds } : undefined,
            color: `hsl(${100 - powermodeCombo * 1.2}, 100%, 45%)`,
            // The counter grows by up to 25% when a key is pressed in Power Mode, and then shrinks back
            popScale: this.isPowermodeActive && isNewKeystroke ? 1 + Math.min(powermodeCombo, 25) / 100 : 1,
        };

        const createMeterCss = (lightTheme: boolean) => {
            const image = createComboMeterImage({ ...options, lightTheme });
            return objectToCssString({
                content: '""',
                position: 'absolute',
                // The image is sized in units of its font size, which is relative to the editor's font size
                ['font-size']: `${config.comboCounterSize}em`,
                // NOTE: This positions the element off the screen when there is horizontal scroll
                // so this feature works best when "word wrap" is enabled.
                // The image has padding for the glow, so it is moved by that much to align its content.
                right: `calc(5% - ${image.padding}em)`,
                top: getMeterTop(`20px - ${image.padding}em`),
                width: `${image.width}em`,
                height: `${image.height}em`,
                ['background-image']: `url("${image.uri}")`,
                ['background-size']: '100% 100%',
                ['background-repeat']: 'no-repeat',
                // NOTE: Suggestion UI will still appear on top of the combo, but that is probably a good thing
                // so the extension doesn't interfere with actual usage of the product
                ['z-index']: 1,
                ['pointer-events']: 'none',
            });
        };

        const decoration = vscode.window.createTextEditorDecorationType({
            ...createPseudoElementDecoration("::after", createMeterCss(false)),
            isWholeLine: true,
            rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
            light: createPseudoElementDecoration("::after", createMeterCss(true)),
        });

        this.decoration = replaceDecoration(editor, this.decoration, decoration, [range]);
        this.renderedEditor = editor;
        this.renderedRange = range;
    }
}

interface ComboMeterImageOptions {
    /** The counter text, or undefined to hide the counter */
    counter: string | undefined;
    /** The remaining and total time of the combo in milliseconds, or undefined to hide the timer */
    timer: { timeLeft: number, duration: number } | undefined;
    /** The color of the glow, and of the outline in light themes */
    color: string;
    /** The scale the counter animates from when it "pops" */
    popScale: number;
    lightTheme?: boolean;
}

interface ComboMeterImage {
    uri: string;
    /** The size of the image and of its padding, in units of the counter's font size (em) */
    width: number;
    height: number;
    padding: number;
}

// The image's coordinates use 100 units per em of the counter's font size.
const PADDING = 40; // Room for the glow
const TIMER_WIDTH = 150;
const TIMER_HEIGHT = 20;
const COUNTER_TOP = 50;
const COUNTER_HEIGHT = 120;
const COUNTER_BASELINE = 90;
// Slightly wider than most monospace fonts so the counter isn't cut off
const COUNTER_CHARACTER_WIDTH = 65;
const POP_DURATION = "0.5s";

let imageId = 0;

/**
 * Draws the meter as an SVG image that animates itself: the timer shrinks until the combo times out,
 * and the counter shrinks back to its normal size after it "pops".
 */
function createComboMeterImage({ counter, timer, color, popScale, lightTheme }: ComboMeterImageOptions): ComboMeterImage {
    // Because the text is a very light color, a colored outline is needed
    // to make it stand out sufficiently on a light theme
    const outline = lightTheme ? ` stroke="${color}" stroke-width="5"` : "";

    const counterWidth = counter ? Math.ceil(counter.length * COUNTER_CHARACTER_WIDTH * popScale) : 0;
    const right = PADDING + Math.max(counterWidth, timer ? TIMER_WIDTH : 0);
    const width = right + PADDING;
    const height = PADDING + (counter ? COUNTER_TOP + Math.ceil(COUNTER_HEIGHT * popScale) : TIMER_HEIGHT) + PADDING;

    const parts: string[] = [];

    if (timer) {
        const timerWidth = TIMER_WIDTH * timer.timeLeft / timer.duration;
        const duration = `${Math.round(timer.timeLeft)}ms`;
        parts.push(
            `<rect x="${right - timerWidth}" y="${PADDING}" width="${timerWidth}" height="${TIMER_HEIGHT}" fill="white"${outline}>` +
            `<animate attributeName="width" from="${timerWidth}" to="0" dur="${duration}" fill="freeze"/>` +
            `<animate attributeName="x" from="${right - timerWidth}" to="${right}" dur="${duration}" fill="freeze"/>` +
            `</rect>`);
    }

    if (counter) {
        // Scale the counter around its top right corner so it grows down and to the left like the rest of the meter
        const pop = popScale > 1
            ? `<animateTransform attributeName="transform" type="scale" values="${popScale};1" keyTimes="0;1" calcMode="spline" keySplines="0.2 0.8 0.2 1" dur="${POP_DURATION}" fill="freeze"/>`
            : "";
        parts.push(
            `<g transform="translate(${right} ${PADDING + COUNTER_TOP})"><g>${pop}` +
            `<text y="${COUNTER_BASELINE}" text-anchor="end" font-family="monospace" font-weight="900" font-size="100" fill="white"${outline}>${counter}</text>` +
            `</g></g>`);
    }

    // The id makes every image unique, so each one starts its animations from the beginning
    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><!--${imageId++}-->` +
        `<defs><filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">` +
        `<feDropShadow dx="0" dy="0" stdDeviation="18" flood-color="${color}"/></filter></defs>` +
        `<g filter="url(#glow)">${parts.join("")}</g></svg>`;

    return {
        uri: `data:image/svg+xml,${encodeURIComponent(svg)}`,
        width: width / 100,
        height: height / 100,
        padding: PADDING / 100,
    };
}
