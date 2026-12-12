const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
const css = page => read('pages/' + page + '/index.wxss')
  .replace(/@import "..\/..\/(styles\/[^"]+)";/g, (_, name) => read(name));

test('native navigation and scroll boundaries stay dark across subscription and draw pages', () => {
  for (const page of ['maincar-application', 'blind-box-showroom', 'blind-box-package']) {
    const nav = JSON.parse(read('pages/' + page + '/index.json'));
    assert.equal(nav.navigationBarTextStyle, 'white', page);
    assert.equal(nav.navigationBarBackgroundColor, '#070809', page);
    assert.equal(nav.backgroundColor, nav.navigationBarBackgroundColor, page);
    assert.match(css(page), /page[^{]*\{[^}]*background:\s*#070809/, page);
    assert.match(css(page), /env\(safe-area-inset-bottom\)/, page);
  }
});

// app.wxss dims disabled controls globally. Give these controls their own legible text/background pair.
function contrast(a, b) {
  const luminance = hex => hex.match(/../g).reduce((sum, byte, i) => {
    const value = parseInt(byte, 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  }, .05);
  const ratio = luminance(a) / luminance(b);
  return Math.max(ratio, 1 / ratio);
}
test('active and unavailable application labels are readable on both product routes', () => {
  for (const [route, button] of [['maincar-application', '.luxury-primary'], ['blind-box-package', '.detail-action']]) {
    const rules = css(route).split('}').map(r => r.split('{'));
    for (const state of ['', '[disabled]']) {
      const style = rules.filter(([selectors]) => selectors.split(',').some(s => s.trim().endsWith(button + state)))
        .map(([, declaration]) => declaration).join(';');
      const value = key => [...style.matchAll(new RegExp(key + ':\\s*#([0-9a-f]{6})', 'gi'))].at(-1)?.[1];
      const ink = value('color'), surface = value('background');
      assert.ok(ink && surface && contrast(ink, surface) >= 4.5, route + ' ' + state + ' contrast');
      if (state) assert.match(style, /opacity:\s*1\b/);
      else assert.match(style, /min-height:\s*(4[4-9]|[5-9]\d)px/);
    }
  }
});

test('draw showroom keeps edge-to-edge photo, readable fade and an accessible retry control', () => {
  const styles = css('blind-box-showroom');
  assert.match(styles, /\.fade\s*\{[^}]*linear-gradient\([^}]*#070809/);
  assert.match(styles, /\.status button\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
  assert.match(read('pages/blind-box-showroom/index.wxml'), /drawPoster[^>]+mode="aspectFill"/);
});
