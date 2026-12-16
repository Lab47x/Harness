// Generated from src/runner/review_journey.cts by npm run generate.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Executed by node -e inside an offline container. Load the image's
// Playwright before reading any page. The archive is under /tmp/site and
// is never on Node's module search path.
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const origin = 'https://review.invalid';
const root = path.resolve('site');
const mime = { html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2' };
async function serve(route) {
    try {
        const request = route.request(), u = new URL(request.url());
        if (request.method() !== 'GET' || u.origin !== origin || u.username || u.password)
            return route.abort();
        const parts = decodeURIComponent(u.pathname.slice(1)).split('/');
        if (!parts.at(-1))
            parts[parts.length - 1] = 'index.html';
        if (parts.some(p => !p || p.startsWith('.') || /[\\:\x00-\x1f]|secret|credential|node_modules/i.test(p)))
            return route.abort();
        const type = mime[path.extname(parts.at(-1) ?? '').slice(1).toLowerCase()];
        const file = path.join(root, ...parts);
        if (!type || await fs.realpath(file) !== file)
            return route.abort();
        const info = await fs.stat(file);
        if (!info.isFile() || info.size > 4 * 1024 * 1024)
            return route.abort();
        return route.fulfill({ body: await fs.readFile(file), contentType: type });
    }
    catch {
        await route.abort().catch(() => { });
    }
}
function isJourney(input) {
    return typeof input === 'object' && input !== null &&
        'page' in input && typeof input.page === 'string' &&
        'record' in input && typeof input.record === 'boolean' &&
        'steps' in input && Array.isArray(input.steps) && input.steps.every(step => typeof step === 'string');
}
async function run({ page: entry, steps, record }) {
    const browser = await chromium.launch({ headless: true });
    const result = { completed: 0, frames: [], passed: false };
    try {
        const context = await browser.newContext({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block', acceptDownloads: false });
        await context.route('**/*', serve);
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        let interrupted = false;
        page.on('dialog', d => { interrupted = true; d.dismiss().catch(() => { }); });
        context.on('page', popup => { interrupted = true; popup.close().catch(() => { }); });
        const capture = async () => {
            if (interrupted || new URL(page.url()).origin !== origin)
                throw Error('Page changed');
            if (record) {
                const frame = await page.screenshot({ type: 'jpeg', quality: 55, animations: 'disabled',
                    mask: [page.locator('input,textarea,[contenteditable]')] });
                if (frame.length > 180000)
                    throw Error('Frame too large');
                result.frames.push(frame.toString('base64'));
            }
        };
        const response = await page.goto(origin + '/' + entry.split('/').map(encodeURIComponent).join('/'));
        if (!response?.ok())
            throw Error('Entry unavailable');
        await capture();
        result.opened = true;
        for (const step of steps) {
            if (step.startsWith('click '))
                await page.locator('css=' + step.slice(6)).click();
            else if (step.startsWith('expect '))
                await page.getByText(step.slice(7), { exact: true }).waitFor({ state: 'visible' });
            else
                throw Error('Step unavailable');
            await capture();
            result.completed++;
        }
        result.passed = true;
    }
    catch {
        // Never return page strings, selectors, console logs or raw browser errors.
    }
    finally {
        await browser.close();
    }
    process.stdout.write(JSON.stringify(result));
}
async function main() {
    const input = JSON.parse(process.argv[1] ?? '');
    if (!isJourney(input))
        throw Error('Invalid review journey');
    await run(input);
}
main().catch(() => { process.exitCode = 1; });
