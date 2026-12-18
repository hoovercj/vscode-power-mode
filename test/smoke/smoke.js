// UI smoke test: launches a downloaded VS Code with Power Mode, types in an editor and streams a chat response
// (from the test-only @fixture participant), and checks that Power Mode's effects actually appear. Power Mode depends
// on VS Code's internal DOM and CSS, which can change in any build, so this is the canary for new VS Code versions.
//
// Usage: node test/smoke/smoke.js [--vscode insiders|stable|<version>] [--out <dir>] [--update-baseline]
// Writes report.json, report.md, screenshots and (on failure) the generated CSS and chat DOM to the out directory.
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { downloadAndUnzipVSCode } = require('@vscode/test-electron');
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const arg = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const version = arg('--vscode', 'stable');
const root = path.resolve(__dirname, '..', '..');
const fixture = path.join(root, 'test', 'fixtures', 'chat-fixture');
const outDir = path.resolve(arg('--out', path.join(root, 'test-results', version)));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const SETTINGS = {
    'powermode.enabled': true,
    'powermode.presets': 'particles',
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'window.restoreWindows': 'none',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'telemetry.telemetryLevel': 'off',
    'security.workspace.trust.enabled': false,
    // Without MCP servers, the response only has what the fixture streams
    'chat.mcp.access': 'none',
    'chat.mcp.autostart': 'never',
    'chat.mcp.discovery.enabled': { 'claude-desktop': false, copilot: false, windsurf: false, 'cursor-global': false, 'cursor-workspace': false },
};

/** The results of all checks, in order */
const checks = [];
function check(name, ok, details = '', { required = true } = {}) {
    checks.push({ name, ok: !!ok, required, details });
    console.log(`${ok ? 'PASS' : required ? 'FAIL' : 'WARN'}  ${name}${details ? ` (${details})` : ''}`);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
        server.on('error', reject);
    });
}

function killTree(child) {
    if (!child || child.exitCode !== null) {
        return;
    }
    try {
        if (process.platform === 'win32') {
            execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
        } else {
            process.kill(-child.pid, 'SIGKILL');
        }
    } catch {
        // Already gone
    }
}

async function connect(port, child) {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            throw new Error(`VS Code exited with code ${child.exitCode} before it could be connected to`);
        }
        try {
            const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
            for (let i = 0; i < 60; i++) {
                const page = browser.contexts().flatMap(context => context.pages()).find(page => page.url().includes('workbench'));
                if (page) {
                    return { browser, page };
                }
                await sleep(500);
            }
            await browser.close();
        } catch {
            // Not listening yet
        }
        await sleep(1000);
    }
    throw new Error('Timed out connecting to VS Code');
}

/** Closes the first-run welcome dialog of newer VS Code versions, which blocks clicks */
async function dismissOnboarding(page) {
    for (let i = 0; i < 10; i++) {
        const overlay = page.locator('.onboarding-a-overlay.visible');
        if (!await overlay.count()) {
            return;
        }
        await page.keyboard.press('Escape');
        await sleep(500);
    }
}

async function testEditor(page) {
    // Power Mode activates after startup, and injects its chat CSS when it does
    const active = await page.waitForFunction(() => [...document.styleSheets].some(sheet => {
        try { return [...sheet.cssRules].some(rule => rule.cssText.includes('--powermode-')); } catch { return false; }
    }), null, { timeout: 60000, polling: 250 }).then(() => true, () => false);
    check('Power Mode activates', active);

    const editor = page.locator('.editor-group-container .monaco-editor .view-lines').first();
    await editor.waitFor({ timeout: 30000 });
    await editor.click();
    await page.keyboard.press('Control+End');

    // Samples every frame while typing: explosions (pseudo elements with an image), the combo meter (an SVG image with
    // the count) and the screen shake (a translate on the editor's content)
    await page.evaluate(() => {
        const state = window.__powermodeEditor = { explosions: 0, combo: 0, shake: false, stop: false };
        const decode = uri => {
            const data = uri.slice(uri.indexOf(',') + 1);
            try { return uri.includes(';base64,') ? atob(data) : decodeURIComponent(data); } catch { return ''; }
        };
        const tick = () => {
            let explosions = 0;
            for (const element of document.querySelectorAll('.editor-group-container .monaco-editor .overflow-guard *')) {
                for (const pseudo of ['::before', '::after']) {
                    const style = getComputedStyle(element, pseudo);
                    const image = `${style.backgroundImage} ${style.maskImage || style.webkitMaskImage || ''}`;
                    // Computed styles always quote URLs, and the combo meter's SVG contains parentheses
                    const url = /url\("([^"]*)"\)/.exec(image)?.[1];
                    if (!url) {
                        continue;
                    }
                    const count = /image\/svg/.test(url) && />(\d+)×</.exec(decode(url));
                    if (/image\/svg/.test(url) && !count && !state.unreadSvg) {
                        state.unreadSvg = decode(url).slice(0, 300);
                    }
                    if (count) {
                        state.combo = Math.max(state.combo, Number(count[1]));
                    } else if (style.visibility !== 'hidden' && style.display !== 'none') {
                        explosions++;
                    }
                }
            }
            state.explosions = Math.max(state.explosions, explosions);
            const lines = document.querySelector('.editor-group-container .monaco-editor.focused .lines-content');
            if (lines && !['none', '', '0px', '0px 0px'].includes(getComputedStyle(lines).translate)) {
                state.shake = true;
            }
            if (!state.stop) {
                requestAnimationFrame(tick);
            }
        };
        requestAnimationFrame(tick);
    });

    await page.keyboard.type('const power = "mode"; // explosions!!', { delay: 60 });
    await sleep(500);
    const result = await page.evaluate(() => { window.__powermodeEditor.stop = true; return window.__powermodeEditor; });
    await page.screenshot({ path: path.join(outDir, 'editor.png') });

    check('editor: explosions appear while typing', result.explosions > 0, `up to ${result.explosions} at once`);
    check('editor: combo meter counts', result.combo >= 10, `reached ${result.combo}×${result.unreadSvg ? `; unread SVG: ${result.unreadSvg}` : ''}`);
    check('editor: screen shakes', result.shake);
}

/** Opens chat with the Local session type and the fixture's model, which chat needs to run @fixture without a sign-in */
async function prepareChat(page) {
    const input = page.locator('.interactive-input-part .monaco-editor .view-lines:visible').first();
    if (!await input.count()) {
        await page.keyboard.press('Control+Alt+I');
    }
    await input.waitFor({ timeout: 30000 });

    // Newer versions run chat sessions in the "Copilot" agent host by default, which needs a sign-in. The picker can
    // ignore clicks while chat is still starting, so this retries until it says "Local".
    const sessionType = page.locator('.interactive-input-part [class*="chat-session-target"]:visible').first();
    if (await sessionType.count()) {
        const sessionDeadline = Date.now() + 30000;
        let lastRows = [];
        let lastClickError = '';
        while (!/Local/.test(await sessionType.textContent().catch(() => '') || '')) {
            if (Date.now() > sessionDeadline) {
                await page.screenshot({ path: path.join(outDir, 'session-picker.png') });
                throw new Error(`Could not switch chat to the Local session type (picker says "${await sessionType.textContent().catch(() => '?')}", menu rows: ${JSON.stringify(lastRows)}, click error: ${lastClickError || 'none'})`);
            }
            await sessionType.click().catch(() => { });
            await sleep(700);
            lastRows = await page.evaluate(() => [...document.querySelectorAll('.actionList .monaco-list-row, .context-view .monaco-list-row')].filter(row => row.offsetParent).map(row => (row.getAttribute('aria-label') || row.textContent).slice(0, 30)));
            const local = page.locator('.actionList .monaco-list-row[aria-label^="Local"]:visible').first();
            if (await local.count()) {
                await local.click({ timeout: 5000 }).catch(error => { lastClickError = String(error.message).split('\n').slice(0, 6).join(' | '); });
            } else {
                await page.keyboard.press('Escape');
            }
            await sleep(1000);
        }
    }

    const picker = page.locator('.interactive-input-part [aria-label^="Models"]:visible, .interactive-input-part [aria-label*="Pick Model"]:visible').first();
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
        if (/Power Mode fixture model/.test(await picker.getAttribute('aria-label').catch(() => '') || '')) {
            return true;
        }
        await picker.click().catch(() => { });
        await sleep(700);
        const row = page.locator('.actionList .monaco-list-row:visible, .quick-input-widget .monaco-list-row:visible', { hasText: 'Power Mode fixture model' }).first();
        if (await row.count()) {
            await row.click();
        } else {
            await page.keyboard.press('Escape');
        }
        await sleep(1000);
    }
    return false;
}

async function testChat(page) {
    const ready = await prepareChat(page);
    check('chat: the fixture model can be selected', ready);
    if (!ready) {
        return;
    }

    // Every selector in Power Mode's chat CSS, to report the ones that never match while the response streams (a sign
    // that VS Code renamed something). Selector lists are split into their selectors.
    const selectors = await page.evaluate(() => {
        const found = new Set();
        const split = list => {
            const parts = [];
            let depth = 0;
            let current = '';
            for (const char of list) {
                depth += char === '(' ? 1 : char === ')' ? -1 : 0;
                if (char === ',' && depth === 0) {
                    parts.push(current.trim());
                    current = '';
                } else {
                    current += char;
                }
            }
            return [...parts, current.trim()].filter(Boolean);
        };
        const walk = rules => {
            for (const rule of rules) {
                if (rule.selectorText) {
                    split(rule.selectorText).filter(selector => !selector.includes('::')).forEach(selector => found.add(selector));
                }
                if (rule.cssRules) {
                    walk(rule.cssRules);
                }
            }
        };
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (rule.cssText.includes('interactive-response') && rule.cssText.includes('powermode')) {
                        walk(rule.cssRules || []);
                    }
                }
            } catch {
                // Cross-origin sheets
            }
        }
        return [...found];
    });
    check('chat: Power Mode chat CSS is injected', selectors.length > 0, `${selectors.length} selectors`);

    // Samples every frame while a response streams. Selectors are checked across all the responses, and for a moment after
    // each one completes, so the ones for completed responses are checked too.
    await page.evaluate(selectors => {
        const state = window.__powermodeChat = { stop: false, matched: {}, toolLayouts: [] };
        state.reset = () => Object.assign(state, {
            streaming: false, explosionsAt: {}, duplicates: [], glow: false, glowColors: [], thinkingBox: false, frames: 0,
        });
        state.reset();
        let lastSelectorCheck = 0;
        // The structure of a tool call's title, to tell its layouts apart in the report
        const layout = part => {
            const step = part.querySelector('.progress-step, .chat-confirmation-widget-title');
            const path = [];
            for (let element = step; element && element !== part; element = element.parentElement) {
                path.unshift(element.className ? '.' + String(element.className).trim().split(/\s+/)[0] : element.tagName.toLowerCase());
            }
            return path.join(' > ');
        };
        const tick = () => {
            const response = [...document.querySelectorAll('.interactive-response.chat-response-loading')].find(element => element.offsetParent);
            if (response) {
                state.streaming = true;
                state.frames++;
                if (response.querySelector('.chat-thinking-box')) {
                    state.thinkingBox = true;
                }
                for (const part of response.querySelectorAll('.chat-tool-invocation-part')) {
                    const shape = layout(part);
                    if (shape && !state.toolLayouts.includes(shape)) {
                        state.toolLayouts.push(shape);
                    }
                }
                // Explosions: write heads whose ::before is anchored and visible
                const perPart = new Map();
                for (const element of response.querySelectorAll('*')) {
                    const style = getComputedStyle(element, '::before');
                    if (style.positionAnchor !== '--powermode-write-head' || style.position !== 'absolute' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
                        continue;
                    }
                    const part = element.closest('.chat-tool-invocation-part, .chat-thinking-tool-wrapper, .chat-working-progress-anchor, li, .chat-markdown-part > *');
                    const kind = !part ? 'other'
                        : part.closest('.chat-thinking-box') ? 'thinking'
                        : part.matches('.chat-tool-invocation-part') ? 'tool'
                        : part.matches('.chat-working-progress-anchor') ? 'progress'
                        : 'text';
                    state.explosionsAt[kind] = (state.explosionsAt[kind] || 0) + 1;
                    if (part) {
                        perPart.set(part, (perPart.get(part) || 0) + 1);
                    }
                }
                for (const [part, count] of perPart) {
                    if (count > 1 && state.duplicates.length < 5) {
                        state.duplicates.push(`${count} in ${part.className || part.tagName}: ${part.textContent.trim().slice(0, 60)}`);
                    }
                }
                // Glow on the text being written, and the color of the glow clock
                const latest = [...response.querySelectorAll('.value > .chat-markdown-part')].pop();
                let text = latest && latest.lastElementChild;
                if (text && /^(UL|OL)$/.test(text.tagName)) {
                    text = text.lastElementChild;
                }
                if (text && getComputedStyle(text).filter.includes('drop-shadow')) {
                    state.glow = true;
                }
                const color = getComputedStyle(response).getPropertyValue('--powermode-glow-color').trim();
                if (color && !state.glowColors.includes(color) && state.glowColors.length < 50) {
                    state.glowColors.push(color);
                }
            }
            // Selector coverage (not every frame, it's slow)
            if (state.streaming && performance.now() - lastSelectorCheck > 100) {
                lastSelectorCheck = performance.now();
                for (const selector of selectors) {
                    if (state.matched[selector] !== true) {
                        try {
                            state.matched[selector] = !!document.querySelector(selector);
                        } catch {
                            state.matched[selector] = 'invalid';
                        }
                    }
                }
            }
            if (!state.stop) {
                requestAnimationFrame(tick);
            }
        };
        requestAnimationFrame(tick);
    }, selectors);

    // Sends a prompt to @fixture and samples its response until it completes. With `stopAt`, the response is stopped
    // once that text appears (like the user pressing Stop while a tool runs).
    const send = async (prompt, stopAt) => {
        await page.evaluate(() => window.__powermodeChat.reset());
        const input = page.locator('.interactive-input-part .monaco-editor .view-lines:visible').first();
        await input.click();
        // @fixture is sticky, so the input can already start with it
        await page.keyboard.press('Control+A');
        await page.keyboard.press('Delete');
        await page.keyboard.insertText(`@fixture ${prompt}`);
        await sleep(300);
        await page.keyboard.press('Enter');

        let streamed = false;
        let duration;
        const sentAt = Date.now();
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
            // Allow the fixture's tool call if VS Code asks
            const allow = page.locator('.interactive-response .chat-confirmation-widget .monaco-button:visible', { hasText: /^(Allow|Continue)/ }).first();
            if (await allow.count()) {
                await allow.click().catch(() => { });
            }
            if (stopAt && await page.locator('.interactive-response.chat-response-loading', { hasText: stopAt }).count()) {
                await sleep(500);
                await page.locator('.interactive-input-part [aria-label^="Cancel"]:visible, .interactive-input-part [aria-label^="Stop"]:visible').first().click().catch(() => { });
                stopAt = undefined;
            }
            const started = await page.evaluate(() => window.__powermodeChat.streaming);
            const loading = await page.locator('.interactive-response.chat-response-loading').count();
            if (started && !loading) {
                duration = Date.now() - sentAt;
                streamed = true;
                break;
            }
            await sleep(200);
        }
        // Keep checking selectors for a moment after the response completes
        await sleep(1500);
        const result = await page.evaluate(() => JSON.parse(JSON.stringify(window.__powermodeChat)));
        const text = await page.evaluate(() => [...document.querySelectorAll('.interactive-response')].filter(element => element.offsetParent).pop()?.textContent || '');
        return { ...result, streamed, text, duration };
    };

    // A response with everything: progress, a tool call, paragraphs, a list, a code block and a last line
    const full = await send('hello');
    await page.screenshot({ path: path.join(outDir, 'chat.png') });
    check('chat: the fixture response streams', full.streamed && full.text.includes('Power level'), full.streamed ? '' : 'timed out');
    check('chat: explosions follow the progress indicator', full.explosionsAt.progress > 0);
    check('chat: explosions follow tool calls', full.explosionsAt.tool > 0);
    check('chat: explosions follow the text', full.explosionsAt.text > 0);
    check('chat: new text glows', full.glow);
    check('chat: the glow cycles through colors', full.glowColors.length >= 2, `${full.glowColors.length} colors`);

    // Responses that end with a list and with a tool call, which keep their last explosion when they complete
    const list = await send('list');
    check('chat: a response ending with a list streams', list.streamed && list.explosionsAt.text > 0);
    const tool = await send('tool');
    check('chat: a response ending with a tool call streams', tool.streamed && tool.explosionsAt.tool > 0);
    const simpleTool = await send('simple-tool');
    check('chat: a response ending with a plain tool call streams', simpleTool.streamed && simpleTool.explosionsAt.tool > 0);
    // Stopped while a tool call runs, so the response ends with a running tool call
    const stopped = await send('stop', 'Waiting for more power');
    // The tool waits 30 seconds unless it's stopped
    check('chat: a response stopped during a tool call', stopped.streamed && stopped.explosionsAt.tool > 0 && stopped.duration < 20000, `completed after ${Math.round(stopped.duration / 1000)}s`);

    // Thinking, with tool calls grouped in a thinking box. It uses a proposed API, so it only warns if the API changed.
    const thinking = await send('thinking');
    await page.screenshot({ path: path.join(outDir, 'chat-thinking.png') });
    const hasThinkingApi = !thinking.text.includes('no thinking API');
    check('chat: thinking is shown in a thinking box', thinking.streamed && thinking.thinkingBox, hasThinkingApi ? '' : 'the thinking API is missing', { required: hasThinkingApi });
    check('chat: explosions follow thinking', thinking.explosionsAt.thinking > 0 || thinking.explosionsAt.progress > 0, JSON.stringify(thinking.explosionsAt), { required: hasThinkingApi });

    const duplicates = [full, list, tool, simpleTool, stopped, thinking].flatMap(response => response.duplicates);
    check('chat: one explosion per write head', duplicates.length === 0, duplicates.join('; '));
    const result = await page.evaluate(() => { window.__powermodeChat.stop = true; return window.__powermodeChat; });
    console.log(`Tool call layouts: ${JSON.stringify(result.toolLayouts)}`);

    // Selectors that are expected not to match in the fixture's short response: positions of explosion variations
    // past the end of the response, and the ones in the baseline (for parts the fixture doesn't have)
    const baselineFile = path.join(__dirname, 'expected-unmatched.json');
    const baseline = new Set(JSON.parse(fs.readFileSync(baselineFile, 'utf8')).selectors);
    const expected = selector => /:nth-(last-)?child\((10n\+\d+|n\+11|\d+)\)/.test(selector) && !/:nth-last-child\(-n/.test(selector);
    const unmatched = Object.entries(result.matched)
        .filter(([selector, matched]) => matched !== true && !expected(selector))
        .map(([selector, matched]) => matched === 'invalid' ? `${selector} (invalid)` : selector);
    if (args.includes('--update-baseline')) {
        const contents = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
        contents.selectors = [...unmatched].sort();
        fs.writeFileSync(baselineFile, JSON.stringify(contents, null, 2) + '\n');
        console.log(`Updated ${baselineFile}`);
    }
    const newlyUnmatched = unmatched.filter(selector => !baseline.has(selector));
    check('chat: every chat CSS selector still matches something', newlyUnmatched.length === 0,
        newlyUnmatched.length ? `${newlyUnmatched.length} stopped matching` : `${unmatched.length} expected not to match`, { required: false });
    return { unmatched: newlyUnmatched, toolLayouts: result.toolLayouts };
}

async function saveDiagnostics(page) {
    const { css, dom } = await page.evaluate(() => {
        let css = '';
        for (const sheet of document.styleSheets) {
            try {
                for (const rule of sheet.cssRules) {
                    if (rule.cssText.includes('powermode')) {
                        // Leave out the embedded images
                        css += rule.cssText.replace(/data:[^"')]*/g, 'data:…') + '\n\n';
                    }
                }
            } catch {
                // Cross-origin sheets
            }
        }
        const chat = [...document.querySelectorAll('.interactive-list')].find(element => element.offsetParent);
        return { css, dom: chat ? chat.outerHTML : '' };
    });
    fs.writeFileSync(path.join(outDir, 'powermode.css'), css);
    fs.writeFileSync(path.join(outDir, 'chat-dom.html'), dom);
}

function writeReport(vscodeVersion, extra) {
    const failed = checks.filter(check => !check.ok && check.required);
    const report = { vscode: version, vscodeVersion, platform: process.platform, passed: failed.length === 0, checks, ...extra };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    const lines = [
        `### Power Mode smoke test: VS Code ${version}${vscodeVersion ? ` (${vscodeVersion})` : ''}`,
        '',
        '| Result | Check | Details |',
        '|---|---|---|',
        ...checks.map(check => `| ${check.ok ? '✅' : check.required ? '❌' : '⚠️'} | ${check.name} | ${check.details.replace(/\|/g, '\\|')} |`),
    ];
    if (extra.unmatched && extra.unmatched.length) {
        lines.push('', '<details><summary>Chat CSS selectors that stopped matching</summary>', '', ...extra.unmatched.map(selector => `- \`${selector}\``), '', '</details>');
    }
    fs.writeFileSync(path.join(outDir, 'report.md'), lines.join('\n') + '\n');
    return report;
}

(async () => {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'powermode-smoke-'));
    const workspace = path.join(temp, 'workspace');
    fs.mkdirSync(workspace);
    fs.writeFileSync(path.join(workspace, 'test.js'), '// Power Mode smoke test\n\n');
    fs.mkdirSync(path.join(temp, 'profile', 'User'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'profile', 'User', 'settings.json'), JSON.stringify(SETTINGS, null, 2));

    let child;
    let browser;
    let page;
    let vscodeVersion;
    let extra = {};
    try {
        const executable = await downloadAndUnzipVSCode({ version, cachePath: path.join(root, '.vscode-test') });
        const port = await freePort();
        const launchArgs = [
            `--user-data-dir=${path.join(temp, 'profile')}`,
            `--extensions-dir=${path.join(temp, 'extensions')}`,
            `--extensionDevelopmentPath=${root}`,
            `--extensionDevelopmentPath=${fixture}`,
            // Stable only allows proposed APIs for extensions named here (the fixture renders a tool call with one)
            '--enable-proposed-api=powermode-test.powermode-chat-fixture',
            `--remote-debugging-port=${port}`,
            '--skip-welcome',
            '--skip-release-notes',
            '--disable-workspace-trust',
            '--new-window',
            ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
            workspace,
            path.join(workspace, 'test.js'),
        ];
        child = spawn(executable, launchArgs, { detached: process.platform !== 'win32', stdio: 'ignore' });
        ({ browser, page } = await connect(port, child));
        vscodeVersion = await page.evaluate(() => navigator.userAgent.match(/Code[^/]*\/([\d.]+)/)?.[1]);
        console.log(`Connected to VS Code ${version} (${vscodeVersion})`);
        await page.waitForSelector('.monaco-workbench', { timeout: 60000 });
        await sleep(3000);
        await dismissOnboarding(page);

        await testEditor(page);
        extra = await testChat(page) || {};
    } catch (error) {
        check('the smoke test ran to the end', false, String(error && error.message || error).split('\n')[0]);
    } finally {
        if (page) {
            const failed = checks.some(check => !check.ok);
            await page.screenshot({ path: path.join(outDir, 'final.png') }).catch(() => { });
            if (failed) {
                await saveDiagnostics(page).catch(() => { });
            }
        }
        await browser?.close().catch(() => { });
        killTree(child);
        await sleep(1000);
        fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
    }

    const report = writeReport(vscodeVersion, extra);
    console.log(`\n${report.passed ? 'Smoke test passed' : 'Smoke test FAILED'} on VS Code ${version}${vscodeVersion ? ` (${vscodeVersion})` : ''}. Report: ${outDir}`);
    process.exitCode = report.passed ? 0 : 1;
})();
