import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * The syntax highlighting scopes whose colors are used for the chat glow, in order: the colors people recognize as
 * their theme's (keywords, declarations, functions, strings, types and numbers), and the semantic token types that
 * get the same colors when semantic highlighting is on
 */
const GLOW_SCOPES = [
    { scope: "keyword.control", semantic: ["keyword"] },
    { scope: "storage.type", semantic: [] },
    { scope: "entity.name.function", semantic: ["function", "method"] },
    { scope: "string.quoted", semantic: ["string"] },
    { scope: "entity.name.type.class", semantic: ["class", "type"] },
    { scope: "constant.numeric", semantic: ["number"] },
];

// The tokenColorCustomizations shortcuts for the scopes above
const CUSTOMIZATION_SCOPES: { [key: string]: string } = {
    keywords: "keyword",
    functions: "entity.name.function",
    strings: "string",
    types: "entity.name.type",
    numbers: "constant.numeric",
};

// Colors that are nearly grey (their chroma, 0 to 255, is lower than this) look like plain text when they glow
const MIN_CHROMA = 30;
// Colors that are this close (0 to 441) to the background or to another picked color are left out
const MIN_DISTANCE = 30;

interface TokenRule {
    scope?: string | string[];
    settings?: { foreground?: string };
}

type SemanticTokenColors = { [selector: string]: string | { foreground?: string } };

interface ThemeFile {
    include?: string;
    colors?: { [key: string]: string };
    tokenColors?: TokenRule[] | string;
    semanticHighlighting?: boolean;
    semanticTokenColors?: SemanticTokenColors;
}

interface LoadedTheme {
    colors: { [key: string]: string };
    tokenColors: TokenRule[];
    semanticHighlighting?: boolean;
    semanticTokenColors: SemanticTokenColors;
}

/**
 * @returns the colors of the active color theme's syntax highlighting (with the user's color customizations), or an
 * empty list if the theme can't be found or read
 */
export function getThemeGlowColors(): string[] {
    try {
        const themeId = getActiveThemeId();
        const theme = themeId ? loadContributedTheme(themeId) : undefined;
        if (!themeId || !theme) {
            return [];
        }

        const tokenCustomizations = getCustomizations("editor", "tokenColorCustomizations", themeId);
        const rules = [...theme.tokenColors, ...tokenCustomizations.flatMap(getCustomizationRules)];
        const semanticColors = getSemanticTokenColors(theme, themeId);

        const isDark = vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.Light &&
            vscode.window.activeColorTheme.kind !== vscode.ColorThemeKind.HighContrastLight;
        const background = parseColor(theme.colors["editor.background"] ?? (isDark ? "#1e1e1e" : "#ffffff"));

        const candidates = GLOW_SCOPES.map(({ scope, semantic }) =>
            semantic.map(type => semanticColors[type]).find(color => color !== undefined) ?? getScopeColor(rules, scope));
        const picked: string[] = [];
        const pickedRgb: number[][] = [];
        for (const color of candidates) {
            const rgb = color && parseColor(color);
            if (color && rgb && Math.max(...rgb) - Math.min(...rgb) >= MIN_CHROMA &&
                [...(background ? [background] : []), ...pickedRgb].every(other => distance(rgb, other) >= MIN_DISTANCE)) {
                // Opaque, because the glow sets its own transparency
                picked.push(`#${getHexDigits(color)!.slice(0, 6)}`);
                pickedRgb.push(rgb);
            }
        }
        return picked;
    } catch {
        return [];
    }
}

/**
 * A color customization setting (i.e. editor.tokenColorCustomizations): its general values, followed by the values for
 * the active theme, in keys like "[Theme Name]", "[Theme A][Theme B]" or "[Default *]"
 */
function getCustomizations(section: string, key: string, themeId: string): any[] {
    const customizations = vscode.workspace.getConfiguration(section).get<any>(key);
    if (!customizations || typeof customizations !== "object") {
        return [];
    }

    const general: any = {};
    const forTheme: any[] = [];
    for (const [name, value] of Object.entries(customizations)) {
        const themes = /^(\[[^\]]*\])+$/.test(name) ? name.slice(1, -1).split("][") : undefined;
        if (!themes) {
            general[name] = value;
        } else if (value && typeof value === "object" && themes.some(pattern => matchesThemeName(pattern, themeId))) {
            forTheme.push(value);
        }
    }
    return [general, ...forTheme];
}

function matchesThemeName(pattern: string, themeId: string): boolean {
    const regex = pattern.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    return new RegExp(`^${regex}$`, "i").test(themeId);
}

/**
 * The colors of semantic token types (without modifiers or languages) when semantic highlighting is on, from the theme
 * and the user's editor.semanticTokenColorCustomizations
 */
function getSemanticTokenColors(theme: LoadedTheme, themeId: string): { [type: string]: string } {
    const customizations = getCustomizations("editor", "semanticTokenColorCustomizations", themeId);
    let enabled: unknown = vscode.workspace.getConfiguration("editor").get("semanticHighlighting.enabled");
    if (enabled === "configuredByTheme") {
        enabled = theme.semanticHighlighting;
        for (const customization of customizations) {
            if (typeof customization.enabled === "boolean") {
                enabled = customization.enabled;
            }
        }
    }
    if (enabled !== true) {
        return {};
    }

    const result: { [type: string]: string } = {};
    for (const rules of [theme.semanticTokenColors, ...customizations.map(customization => customization.rules ?? {})] as SemanticTokenColors[]) {
        for (const [selector, style] of Object.entries(rules ?? {})) {
            const foreground = typeof style === "string" ? style : style?.foreground;
            if (/^\w+$/.test(selector) && typeof foreground === "string") {
                result[selector] = foreground;
            }
        }
    }
    return result;
}

/**
 * The id of the active color theme. With automatic switching between light and dark, it is the preferred theme for
 * the kind of the active theme.
 */
function getActiveThemeId(): string | undefined {
    const workbench = vscode.workspace.getConfiguration("workbench");
    if (vscode.workspace.getConfiguration("window").get<boolean>("autoDetectColorScheme")) {
        switch (vscode.window.activeColorTheme.kind) {
            case vscode.ColorThemeKind.Light: return workbench.get<string>("preferredLightColorTheme");
            case vscode.ColorThemeKind.Dark: return workbench.get<string>("preferredDarkColorTheme");
            case vscode.ColorThemeKind.HighContrast: return workbench.get<string>("preferredHighContrastColorTheme");
            case vscode.ColorThemeKind.HighContrastLight: return workbench.get<string>("preferredHighContrastLightColorTheme");
        }
    }
    return workbench.get<string>("colorTheme");
}

function loadContributedTheme(themeId: string): LoadedTheme | undefined {
    for (const extension of vscode.extensions.all) {
        const themes: any[] = extension.packageJSON?.contributes?.themes ?? [];
        const theme = themes.find(theme => theme.id === themeId) ?? themes.find(theme => theme.label === themeId);
        if (theme?.path) {
            return loadThemeFile(path.join(extension.extensionPath, theme.path), 0);
        }
    }
    return undefined;
}

function loadThemeFile(file: string, depth: number): LoadedTheme {
    const theme: ThemeFile = parseJsonc(fs.readFileSync(file, "utf8"));
    // Themes can include other themes, whose values they override
    const base: LoadedTheme = theme.include && depth < 10 ?
        loadThemeFile(path.join(path.dirname(file), theme.include), depth + 1) :
        { colors: {}, tokenColors: [], semanticTokenColors: {} };

    // Token colors can also be in a separate JSON file (.tmTheme files aren't supported)
    let tokenColors: TokenRule[] = [];
    if (Array.isArray(theme.tokenColors)) {
        tokenColors = theme.tokenColors;
    } else if (typeof theme.tokenColors === "string" && theme.tokenColors.endsWith(".json")) {
        const included = parseJsonc(fs.readFileSync(path.join(path.dirname(file), theme.tokenColors), "utf8"));
        tokenColors = Array.isArray(included) ? included : included.tokenColors ?? [];
    }

    return {
        colors: { ...base.colors, ...(theme.colors ?? {}) },
        tokenColors: [...base.tokenColors, ...tokenColors],
        semanticHighlighting: theme.semanticHighlighting ?? base.semanticHighlighting,
        semanticTokenColors: { ...base.semanticTokenColors, ...(theme.semanticTokenColors ?? {}) },
    };
}

function getCustomizationRules(customizations: any): TokenRule[] {
    const rules: TokenRule[] = Array.isArray(customizations.textMateRules) ? [...customizations.textMateRules] : [];
    for (const [key, scope] of Object.entries(CUSTOMIZATION_SCOPES)) {
        const value = customizations[key];
        const foreground = typeof value === "string" ? value : value?.foreground;
        if (typeof foreground === "string") {
            rules.push({ scope, settings: { foreground } });
        }
    }
    return rules;
}

/**
 * The color of the most specific rule for the scope, like TextMate: a rule's scope matches if it is the scope or one of
 * its parents (e.g. "keyword" matches "keyword.control"), and later rules win over earlier ones that are as specific.
 * Rules that only match in some contexts (with descendant selectors or exclusions) are ignored.
 */
function getScopeColor(rules: TokenRule[], scope: string): string | undefined {
    let color: string | undefined;
    let specificity = -1;
    for (const rule of rules) {
        const foreground = rule.settings?.foreground;
        if (typeof foreground !== "string") {
            continue;
        }
        const scopes = (Array.isArray(rule.scope) ? rule.scope : [rule.scope ?? ""]).flatMap(selector => String(selector).split(","));
        for (const selector of scopes.map(selector => selector.trim())) {
            if (selector && !/[\s-]/.test(selector) && (scope === selector || scope.startsWith(selector + ".")) && selector.length >= specificity) {
                color = foreground;
                specificity = selector.length;
            }
        }
    }
    return color;
}

function parseColor(color: string): number[] | undefined {
    const hex = getHexDigits(color);
    return hex ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) : undefined;
}

// The digits of a hex color in the long form (6 or 8 digits)
function getHexDigits(color: string): string | undefined {
    const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim())?.[1];
    if (!hex || hex.length === 5 || hex.length === 7) {
        return undefined;
    }
    return hex.length <= 4 ? hex.split("").map(digit => digit + digit).join("") : hex;
}

function distance(a: number[], b: number[]): number {
    return Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0));
}

/**
 * Parses JSON with comments and trailing commas, which theme files often have
 */
function parseJsonc(text: string): any {
    let result = "";
    let inString = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inString) {
            result += char;
            if (char === "\\") {
                result += text[++i] ?? "";
            } else if (char === '"') {
                inString = false;
            }
        } else if (char === '"') {
            inString = true;
            result += char;
        } else if (text.startsWith("//", i)) {
            while (i < text.length && text[i] !== "\n") {
                i++;
            }
            result += "\n";
        } else if (text.startsWith("/*", i)) {
            const end = text.indexOf("*/", i + 2);
            i = end === -1 ? text.length : end + 1;
        } else {
            result += char;
        }
    }
    return JSON.parse(result.replace(/,(\s*[}\]])/g, "$1"));
}
