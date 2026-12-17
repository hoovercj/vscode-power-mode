import * as vscode from 'vscode';
import { Shaker } from './screen-shaker';

/**
 * The original screen shake, used when "powermode.shake.legacyMode" is enabled.
 * It "shakes" the text by applying decorations to every line that change its margin or line height.
 */
export class LegacyShaker implements Shaker {
    private negativeX: vscode.TextEditorDecorationType;
    private positiveX: vscode.TextEditorDecorationType;
    private negativeY: vscode.TextEditorDecorationType;
    private positiveY: vscode.TextEditorDecorationType;
    private shakeDecorations: vscode.TextEditorDecorationType[] = [];
    private shakenEditor: vscode.TextEditor | undefined;

    // A range that represents the full document. A top margin is applied
    // to this range which will push every line down the desired amount
    private fullRange = [new vscode.Range(new vscode.Position(0, 0), new vscode.Position(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER))];

    constructor(intensity: number) {
        this.negativeX = vscode.window.createTextEditorDecorationType(<vscode.DecorationRenderOptions>{
            textDecoration: `none; margin-left: 0px;`
        });

        this.positiveX = vscode.window.createTextEditorDecorationType(<vscode.DecorationRenderOptions>{
            textDecoration: `none; margin-left: ${intensity}px;`
        });

        this.negativeY = vscode.window.createTextEditorDecorationType(<vscode.DecorationRenderOptions>{
            textDecoration: `none; line-height:inherit`
        });

        this.positiveY = vscode.window.createTextEditorDecorationType(<vscode.DecorationRenderOptions>{
            textDecoration: `none; line-height:${(intensity / 2) + 1};`,
        });

        this.shakeDecorations = [
            this.negativeX,
            this.positiveX,
            this.negativeY,
            this.positiveY
        ];
    }

    public dispose = () => {
        this.shakeDecorations.forEach(decoration => decoration.dispose());
    }

    /**
     * "Shake" the screen by applying decorations that set margins
     * to move them horizontally or vertically
     */
    public shake = (editor: vscode.TextEditor) => {
        // A range is created for each line in the document that only applies to the first character
        // This pushes each line to the right by the desired amount without adding spacing between characters
        const xRanges = [];
        for (let i = 0; i < editor.document.lineCount; i++) {
            let textStart = editor.document.lineAt(i).firstNonWhitespaceCharacterIndex;
            xRanges.push(new vscode.Range(new vscode.Position(i, textStart), new vscode.Position(i, textStart + 1)));
        }

        // For each direction, the "opposite" decoration needs cleared
        // before applying the chosen decoration.
        // This approach is used so that the decorations themselves can
        // be reused. My assumption is that this is more performant than
        // disposing and creating a new decoration each time.
        if (Math.random() > 0.5) {
            editor.setDecorations(this.negativeX, []);
            editor.setDecorations(this.positiveX, xRanges);
        } else {
            editor.setDecorations(this.positiveX, []);
            editor.setDecorations(this.negativeX, xRanges);
        }

        if (Math.random() > 0.5) {
            editor.setDecorations(this.negativeY, []);
            editor.setDecorations(this.positiveY, this.fullRange);
        } else {
            editor.setDecorations(this.positiveY, []);
            editor.setDecorations(this.negativeY, this.fullRange);
        }

        this.shakenEditor = editor;
    }

    public unshake = () => {
        this.shakeDecorations.forEach(decoration => {
            // Decorations are set to an empty array insetad of being disposed
            // because it is cheaper to reuse the same decoration later than recreate it
            try {
                this.shakenEditor?.setDecorations(decoration, []);
            } catch {
                // This might fail if the editor is no longer available.
                // But at that point, there's no need to set decorations on it,
                // so that's fine!
            }
        });
    }
}
