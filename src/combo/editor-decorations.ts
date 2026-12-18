import * as vscode from 'vscode';

/**
 * Helpers shared by the editor combo meters. They rely on VS Code copying some decoration values verbatim into the
 * decoration's CSS rule, which allows nesting other rules inside of it.
 */

export const STICKY_SCROLL_LINES_VARIABLE = "--powermode-sticky-scroll-lines";

// VS Code limits editor.stickyScroll.maxLineCount to this
const MAX_STICKY_SCROLL_LINES = 20;

const DEFERRED_DISPOSE_DELAY = 200;

/**
 * The `top` value for a meter element positioned relative to the first visible line, moved below sticky scroll.
 * The containing block is the anchor line, so each 100% is one line height (see createStickyScrollDecoration).
 */
export function getMeterTop(offset: string): string {
    return `calc(var(${STICKY_SCROLL_LINES_VARIABLE}, 0) * 100% + ${offset})`;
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
export function createStickyScrollDecoration(): vscode.TextEditorDecorationType {
    const editor = ".monaco-editor:not(&)";
    // Only count the editor's own sticky widget, not the ones of editors nested in it (e.g. peek views). Using only
    // child combinators also limits how deep :has() searches the editor, which matters because it's evaluated often.
    const stickyLine = "> .overflow-guard > .overlayWidgets > .sticky-widget > .sticky-widget-lines-scrollable > .sticky-widget-lines > .sticky-line-content";

    // Reset the count on every editor so nested editors don't inherit it from the editor containing them
    const rules = [`${editor} { ${STICKY_SCROLL_LINES_VARIABLE}: 0; }`];
    for (let lines = 1; lines <= MAX_STICKY_SCROLL_LINES; lines++) {
        rules.push(`${editor}:has(${stickyLine}:nth-child(${lines})) { ${STICKY_SCROLL_LINES_VARIABLE}: ${lines}; }`);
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
export function replaceDecoration(
    editor: vscode.TextEditor,
    previous: vscode.TextEditorDecorationType | undefined,
    decoration: vscode.TextEditorDecorationType,
    ranges: vscode.Range[],
): vscode.TextEditorDecorationType {
    editor.setDecorations(decoration, ranges);

    if (previous) {
        editor.setDecorations(previous, []);
        setTimeout(() => previous.dispose(), DEFERRED_DISPOSE_DELAY);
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
export function createPseudoElementDecoration(pseudoElement: "::before" | "::after", css: string): vscode.ThemableDecorationRenderOptions {
    return {
        backgroundColor: `transparent; &${pseudoElement} { ${css} }`,
    };
}

export function objectToCssString(settings: any): string {
    let value = '';
    const cssString = Object.keys(settings).map(setting => {
        value = settings[setting];
        if (typeof value === 'string' || typeof value === 'number') {
            return `${setting}: ${value};`
        }
    }).join(' ');

    return cssString;
}
