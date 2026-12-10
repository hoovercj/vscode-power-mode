import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { ComboPluginConfig } from './config';

export type EditorComboMeterConfig = Pick<ComboPluginConfig, "enableComboCounter" | "enableComboTimer" | "comboCounterSize" | "comboCounterThreshold">;

export class EditorComboMeter implements Plugin<EditorComboMeterConfig> {

    private disposables: vscode.Disposable[] = [];
    private config: EditorComboMeterConfig | undefined;
    private comboTimerDecoration: vscode.TextEditorDecorationType;
    private comboCountDecoration: vscode.TextEditorDecorationType;

    private renderedRange: vscode.Range = undefined;
    private renderedComboCount: number = undefined;
    private combo: number = 0;
    private isPowermodeActive: boolean = false;
    private initialPowermodeCombo: number = 0;

    private timerDurationInMilliseconds = 0;
    private timerExpirationTimestampInMilliseconds = 0;
    private readonly TIMER_UPDATE_INTERVAL = 50;
    private static readonly DEFERRED_DISPOSE_DELAY = 200;

    private comboTimerDecorationTimer: NodeJS.Timer;
    private comboCountAnimationTimer: NodeJS.Timer;

    private static readonly STICKY_SCROLL_LINES_VARIABLE = "--powermode-sticky-scroll-lines";
    // VS Code limits editor.stickyScroll.maxLineCount to this
    private static readonly MAX_STICKY_SCROLL_LINES = 20;

    private static readonly DEFAULT_CSS = EditorComboMeter.objectToCssString({
        position: 'absolute',
        // NOTE: This positions the element off the screen when there is horizontal scroll
        // so this feature works best when "word wrap" is enabled.
        // Using "5vw" instead did not limit the position to the viewable width.
        right: "5%",
        // The containing block is the anchor line, so each 100% is one line height (see STICKY_SCROLL_LINES_VARIABLE)
        top: `calc(var(${EditorComboMeter.STICKY_SCROLL_LINES_VARIABLE}, 0) * 100% + 20px)`,

        ['font-family']: "monospace",
        ['font-weight']: "900",

        // NOTE: Suggestion UI will still appear on top of the combo, but that is probaly a good thing
        // so the extension doesn't interfere with actual usage of the product
        ['z-index']: 1,
        ['pointer-events']: 'none',
        ["text-align"]: "center",
    });

    constructor() {
        this.activate();
    }

    private get enabled(): boolean {
        return this.config?.enableComboCounter || this.config?.enableComboTimer;
    }

    public dispose = () => {
        this.removeDecorations();
        while (this.disposables.length) {
            this.disposables.shift().dispose();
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
        this.timerExpirationTimestampInMilliseconds = new Date().getTime() + this.timerDurationInMilliseconds;
        this.isPowermodeActive = data.isPowermodeActive;
        this.updateDecorations(data.activeEditor);
    }

    public onDidChangeConfiguration = (config: ComboPluginConfig) => {
        const oldEnableComboCounter = this.config?.enableComboCounter;
        const oldEnableComboTimer = this.config?.enableComboTimer;
        const oldComboCounterSize = this.config?.comboCounterSize;

        this.config = config;

        if (
            this.config.enableComboCounter === oldEnableComboCounter &&
            this.config.enableComboTimer === oldEnableComboTimer &&
            this.config.comboCounterSize === oldComboCounterSize
        ) {
            return;
        }

        this.removeDecorations();
    }

    private activate = () => {
        this.disposables.push(EditorComboMeter.createStickyScrollDecoration());
        this.disposables.push(vscode.window.onDidChangeTextEditorVisibleRanges((e: vscode.TextEditorVisibleRangesChangeEvent) => {
            this.updateDecorations(e.textEditor);
        }));
    }

    private removeDecorations = () => {
        this.renderedComboCount = 0;
        this.renderedRange = undefined;

        if (this.comboCountDecoration) {
            this.comboCountDecoration.dispose();
            this.comboCountDecoration = null;
        }

        if (this.comboCountAnimationTimer) {
            clearTimeout(this.comboCountAnimationTimer);
            this.comboCountAnimationTimer = null;
        }

        if (this.comboTimerDecoration) {
            this.comboTimerDecoration.dispose();
            this.comboTimerDecoration = null;
        }

        if (this.comboTimerDecorationTimer) {
            clearInterval(this.comboTimerDecorationTimer);
            this.comboTimerDecorationTimer = null;
        }
    }

    private updateDecorations = (editor: vscode.TextEditor) => {
        if (!this.enabled) {
            return;
        }

        const firstVisibleRange = editor.visibleRanges.find(range => !range.isEmpty);

        if (!firstVisibleRange || this.combo < Math.max(1, this.config.comboCounterThreshold)) {
            this.removeDecorations();
            return;
        }

        const position = firstVisibleRange.start;
        const range = new vscode.Range(position, position);

        if (this.combo !== this.renderedComboCount || !range.isEqual(this.renderedRange)) {
            this.renderedComboCount = this.combo;
            this.renderedRange = range;
            const ranges = [range];
            this.createComboCountDecoration(this.combo, ranges, editor);
            this.createComboTimerDecoration(ranges, editor);
        }

    }

    private getSharedStyles = (comboCount: number, frameCount = 0): { textSize: string, color: string } => {
        // Because the size and color do not start to change until Power Mode starts, we cannot use the raw "count" to calculate those values
        // or else there will be a large jump when powermode activates, so instead use the value relative to the combo at which Power Mode started.
        const powerModeCombo = this.isPowermodeActive ? comboCount - this.initialPowermodeCombo : 0;

        const baseTextSize = this.config.comboCounterSize;
        const styleCount = Math.min(powerModeCombo, 25);
        // TODO: Explain how this formula works
        const textSize = this.isPowermodeActive ? ((styleCount * baseTextSize) / 100 * Math.pow(0.5, frameCount * 0.2) + baseTextSize) : baseTextSize;
        // Only change color in power mode
        const color = `hsl(${(100 - (this.isPowermodeActive ? powerModeCombo : 0) * 1.2)}, 100%, 45%)`;

        return { textSize: `${textSize}em`, color};
    }

    private createComboTimerDecoration(ranges: vscode.Range[], editor: vscode.TextEditor = vscode.window.activeTextEditor) {
        clearTimeout(this.comboTimerDecorationTimer);

        if (!this.config.enableComboTimer) {
            return;
        }

        const updateComboTimerDecoration = () => {
            const timeLeft = this.timerExpirationTimestampInMilliseconds - new Date().getTime();

            if (timeLeft <= 0) {
                clearTimeout(this.comboTimerDecorationTimer);
                this.comboTimerDecoration?.dispose();
                return;
            }

            const timerWidth = (timeLeft / this.timerDurationInMilliseconds) * 1.5;

            const { textSize, color } = this.getSharedStyles(this.combo);

            const baseCss = EditorComboMeter.objectToCssString({
                ["font-size"]: textSize,
                ["box-shadow"]: `0px 0px 15px ${color}`,
            });

            const lightThemeCss = EditorComboMeter.objectToCssString({
                // Because the text is a very light color, a colored stroke is needed
                // to make it stand out sufficiently on a light theme
                ["border"]: `2px solid ${color}`,
            });

            const createComboTimerCss = (lightTheme?: boolean): string => EditorComboMeter.objectToCssString({
                content: '""',
                ["background-color"]: "white",
                width: `${timerWidth}em`,
                height: "8px",
            }) + ` ${EditorComboMeter.DEFAULT_CSS} ${baseCss} ${lightTheme ? lightThemeCss : ""}`;

            const comboTimerDecoration = vscode.window.createTextEditorDecorationType({
                // Decorations cannot use the same pseudoelement
                ...EditorComboMeter.createPseudoElementDecoration("::before", createComboTimerCss()),
                isWholeLine: true,
                rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
                light: EditorComboMeter.createPseudoElementDecoration("::before", createComboTimerCss(true)),
            });

            this.comboTimerDecoration = EditorComboMeter.replaceDecoration(editor, this.comboTimerDecoration, comboTimerDecoration, ranges);
        }

        this.comboTimerDecorationTimer = setInterval(updateComboTimerDecoration, this.TIMER_UPDATE_INTERVAL);
    }

    private createComboCountDecoration = (count: number, ranges: vscode.Range[], editor: vscode.TextEditor = vscode.window.activeTextEditor) => {
        clearTimeout(this.comboCountAnimationTimer);

        if (!this.config.enableComboCounter) {
            return;
        }

        const animateComboCountDecoration = (frameCount: number) => {
            const { textSize, color } = this.getSharedStyles(count, frameCount);

            const baseCss = EditorComboMeter.objectToCssString({
                ["font-size"]: textSize,
                ["text-shadow"]: `0px 0px 15px ${color}`,
            });

            const lightThemeCss = EditorComboMeter.objectToCssString({
                // Because the text is a very light color, a colored stroke is needed
                // to make it stand out sufficiently on a light theme
                ["-webkit-text-stroke"]: `2px ${color}`,
            });

            const createComboCountCss = (lightTheme?: boolean): string => EditorComboMeter.objectToCssString({
                content: `"${count}×"`,
                ["margin-top"]: "0.5em",
                color: "#FFFFFF",
            }) + ` ${EditorComboMeter.DEFAULT_CSS} ${baseCss} ${lightTheme ? lightThemeCss : ""}`;

            const comboCountDecoration = vscode.window.createTextEditorDecorationType({
                // Note: Different decorations cannot use the same pseudoelement
                ...EditorComboMeter.createPseudoElementDecoration("::after", createComboCountCss()),
                isWholeLine: true,
                rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
                light: EditorComboMeter.createPseudoElementDecoration("::after", createComboCountCss(true)),
            });

            this.comboCountDecoration = EditorComboMeter.replaceDecoration(editor, this.comboCountDecoration, comboCountDecoration, ranges);

            // Only animate in power mode
            if (this.isPowermodeActive && frameCount < 100) {
                this.comboCountAnimationTimer = setTimeout(() => {
                    animateComboCountDecoration(frameCount + 1);
                },
                // Ease-out the animation
                20 + (0.5 * frameCount));
            }
        }

        animateComboCountDecoration(0);
    }

    /**
     * Sticky scroll covers the first visible lines of the editor (where the meter is anchored) with the headers of
     * the scopes containing them, and it is drawn in a layer above all decorations. The API doesn't expose how many
     * lines it shows, so this decoration's CSS counts the sticky widget's lines and stores the count in a CSS variable
     * on each editor, which the meter inherits to move below them. Because this is evaluated by CSS, it updates
     * immediately while scrolling and doesn't depend on the editor.stickyScroll settings.
     *
     * The decoration is never applied to a range because VS Code inserts its CSS when it is created.
     * The nested rules contain "&" (this decoration's selector) so they aren't scoped to this decoration's elements,
     * and ".monaco-editor:not(&)" matches every editor because an editor is never one of those elements.
     */
    private static createStickyScrollDecoration(): vscode.TextEditorDecorationType {
        const editor = ".monaco-editor:not(&)";
        // Only count the editor's own sticky widget, not the ones of editors nested in it (e.g. peek views). Using only
        // child combinators also limits how deep :has() searches the editor, which matters because it's evaluated often.
        const stickyLine = "> .overflow-guard > .overlayWidgets > .sticky-widget > .sticky-widget-lines-scrollable > .sticky-widget-lines > .sticky-line-content";

        // Reset the count on every editor so nested editors don't inherit it from the editor containing them
        const rules = [`${editor} { ${EditorComboMeter.STICKY_SCROLL_LINES_VARIABLE}: 0; }`];
        for (let lines = 1; lines <= EditorComboMeter.MAX_STICKY_SCROLL_LINES; lines++) {
            rules.push(`${editor}:has(${stickyLine}:nth-child(${lines})) { ${EditorComboMeter.STICKY_SCROLL_LINES_VARIABLE}: ${lines}; }`);
        }

        return vscode.window.createTextEditorDecorationType({
            backgroundColor: `transparent; ${rules.join(" ")}`,
        });
    }

    /**
     * Shows `decoration` and hides `previous` without flickering.
     *
     * Disposing a decoration type removes its CSS immediately, but the editor only swaps the decorated elements
     * on its next render, so disposing `previous` right away leaves an unstyled (invisible) meter for a few frames.
     * Instead, its ranges are cleared now (rendered together with the new decoration) and it is disposed afterwards.
     */
    private static replaceDecoration(
        editor: vscode.TextEditor,
        previous: vscode.TextEditorDecorationType | undefined,
        decoration: vscode.TextEditorDecorationType,
        ranges: vscode.Range[],
    ): vscode.TextEditorDecorationType {
        editor.setDecorations(decoration, ranges);

        if (previous) {
            editor.setDecorations(previous, []);
            setTimeout(() => previous.dispose(), EditorComboMeter.DEFERRED_DISPOSE_DELAY);
        }

        return decoration;
    }

    /**
     * Since VS Code 1.88 the text of each line is wrapped in an absolutely positioned span that is only as wide
     * as the text, so `before`/`after` decorations can no longer be positioned relative to the editor's width.
     * Whole line decorations, however, are rendered as full width elements in the editor's overlay layer,
     * so the meter is drawn as a pseudoelement of one of those.
     *
     * VS Code copies the `backgroundColor` value verbatim into the decoration's CSS rule,
     * which allows nesting a rule for the pseudoelement inside of it.
     */
    private static createPseudoElementDecoration(pseudoElement: "::before" | "::after", css: string): vscode.ThemableDecorationRenderOptions {
        return {
            backgroundColor: `transparent; &${pseudoElement} { ${css} }`,
        };
    }

    private static objectToCssString(settings: any): string {
        let value = '';
        const cssString = Object.keys(settings).map(setting => {
            value = settings[setting];
            if (typeof value === 'string' || typeof value === 'number') {
                return `${setting}: ${value};`
            }
        }).join(' ');

        return cssString;
    }
}