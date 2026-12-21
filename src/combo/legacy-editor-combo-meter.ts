import * as vscode from 'vscode';
import { Plugin, PowermodeChangeTextDocumentEventData } from '../plugin';
import { ComboPluginConfig } from './config';
import { EditorComboMeterConfig } from './editor-combo-meter';
import { createPseudoElementDecoration, createStickyScrollDecoration, getMeterTop, objectToCssString, replaceDecoration } from './editor-decorations';

/**
 * The original editor combo meter, used when "powermode.combo.legacyMode" is enabled.
 * It animates the meter by recreating its decorations on every animation frame.
 */
export class LegacyEditorComboMeter implements Plugin<EditorComboMeterConfig> {

    private disposables: vscode.Disposable[] = [];
    private config: EditorComboMeterConfig | undefined;
    private comboTimerDecoration: vscode.TextEditorDecorationType | undefined;
    private comboCountDecoration: vscode.TextEditorDecorationType | undefined;

    private renderedRange: vscode.Range | undefined;
    private renderedComboCount: number | undefined;
    private combo: number = 0;
    private isPowermodeActive: boolean = false;
    private initialPowermodeCombo: number = 0;

    private timerDurationInMilliseconds = 0;
    private timerExpirationTimestampInMilliseconds = 0;
    private readonly TIMER_UPDATE_INTERVAL = 50;

    private comboTimerDecorationTimer: NodeJS.Timeout | undefined;
    private comboCountAnimationTimer: NodeJS.Timeout | undefined;

    private static readonly DEFAULT_CSS = objectToCssString({
        position: 'absolute',
        // NOTE: This positions the element off the screen when there is horizontal scroll
        // so this feature works best when "word wrap" is enabled.
        // Using "5vw" instead did not limit the position to the viewable width.
        right: "5%",
        top: getMeterTop("20px"),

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
        this.disposables.push(createStickyScrollDecoration());
        this.disposables.push(vscode.window.onDidChangeTextEditorVisibleRanges((e: vscode.TextEditorVisibleRangesChangeEvent) => {
            this.updateDecorations(e.textEditor);
        }));
    }

    private removeDecorations = () => {
        this.renderedComboCount = 0;
        this.renderedRange = undefined;

        if (this.comboCountDecoration) {
            this.comboCountDecoration.dispose();
            this.comboCountDecoration = undefined;
        }

        if (this.comboCountAnimationTimer) {
            clearTimeout(this.comboCountAnimationTimer);
            this.comboCountAnimationTimer = undefined;
        }

        if (this.comboTimerDecoration) {
            this.comboTimerDecoration.dispose();
            this.comboTimerDecoration = undefined;
        }

        if (this.comboTimerDecorationTimer) {
            clearInterval(this.comboTimerDecorationTimer);
            this.comboTimerDecorationTimer = undefined;
        }
    }

    private updateDecorations = (editor: vscode.TextEditor) => {
        if (!this.config || !this.enabled) {
            return;
        }

        const firstVisibleRange = editor.visibleRanges.find(range => !range.isEmpty);

        if (!firstVisibleRange || this.combo < Math.max(1, this.config.comboCounterThreshold)) {
            this.removeDecorations();
            return;
        }

        const position = firstVisibleRange.start;
        const range = new vscode.Range(position, position);

        if (this.combo !== this.renderedComboCount || !this.renderedRange || !range.isEqual(this.renderedRange)) {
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

        const baseTextSize = this.config?.comboCounterSize ?? 3; // The setting's default
        const styleCount = Math.min(powerModeCombo, 25);
        // TODO: Explain how this formula works
        const textSize = this.isPowermodeActive ? ((styleCount * baseTextSize) / 100 * Math.pow(0.5, frameCount * 0.2) + baseTextSize) : baseTextSize;
        // Only change color in power mode
        const color = `hsl(${(100 - (this.isPowermodeActive ? powerModeCombo : 0) * 1.2)}, 100%, 45%)`;

        return { textSize: `${textSize}em`, color};
    }

    private createComboTimerDecoration(ranges: vscode.Range[], editor: vscode.TextEditor) {
        clearTimeout(this.comboTimerDecorationTimer);

        if (!this.config?.enableComboTimer) {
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

            const baseCss = objectToCssString({
                ["font-size"]: textSize,
                ["box-shadow"]: `0px 0px 15px ${color}`,
            });

            const lightThemeCss = objectToCssString({
                // Because the text is a very light color, a colored stroke is needed
                // to make it stand out sufficiently on a light theme
                ["border"]: `2px solid ${color}`,
            });

            const createComboTimerCss = (lightTheme?: boolean): string => objectToCssString({
                content: '""',
                ["background-color"]: "white",
                width: `${timerWidth}em`,
                height: "8px",
            }) + ` ${LegacyEditorComboMeter.DEFAULT_CSS} ${baseCss} ${lightTheme ? lightThemeCss : ""}`;

            const comboTimerDecoration = vscode.window.createTextEditorDecorationType({
                // Decorations cannot use the same pseudoelement
                ...createPseudoElementDecoration("::before", createComboTimerCss()),
                isWholeLine: true,
                rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
                light: createPseudoElementDecoration("::before", createComboTimerCss(true)),
            });

            this.comboTimerDecoration = replaceDecoration(editor, this.comboTimerDecoration, comboTimerDecoration, ranges);
        }

        this.comboTimerDecorationTimer = setInterval(updateComboTimerDecoration, this.TIMER_UPDATE_INTERVAL);
    }

    private createComboCountDecoration = (count: number, ranges: vscode.Range[], editor: vscode.TextEditor) => {
        clearTimeout(this.comboCountAnimationTimer);

        if (!this.config?.enableComboCounter) {
            return;
        }

        const animateComboCountDecoration = (frameCount: number) => {
            const { textSize, color } = this.getSharedStyles(count, frameCount);

            const baseCss = objectToCssString({
                ["font-size"]: textSize,
                ["text-shadow"]: `0px 0px 15px ${color}`,
            });

            const lightThemeCss = objectToCssString({
                // Because the text is a very light color, a colored stroke is needed
                // to make it stand out sufficiently on a light theme
                ["-webkit-text-stroke"]: `2px ${color}`,
            });

            const createComboCountCss = (lightTheme?: boolean): string => objectToCssString({
                content: `"${count}×"`,
                ["margin-top"]: "0.5em",
                color: "#FFFFFF",
            }) + ` ${LegacyEditorComboMeter.DEFAULT_CSS} ${baseCss} ${lightTheme ? lightThemeCss : ""}`;

            const comboCountDecoration = vscode.window.createTextEditorDecorationType({
                // Note: Different decorations cannot use the same pseudoelement
                ...createPseudoElementDecoration("::after", createComboCountCss()),
                isWholeLine: true,
                rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
                light: createPseudoElementDecoration("::after", createComboCountCss(true)),
            });

            this.comboCountDecoration = replaceDecoration(editor, this.comboCountDecoration, comboCountDecoration, ranges);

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
}
