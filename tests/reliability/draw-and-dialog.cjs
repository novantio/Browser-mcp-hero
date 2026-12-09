const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');

/** Canvas drawing, form controls, observe queries, per-task dialog policy and task helpers. */
module.exports = async ({ app, url, call, raw, expectError, test, taskId }) => {
  let navigationId = 0;
  const watched = new WeakSet();

  // Opens the draw fixture in the task `act` belongs to and returns its Playwright page.
  const open = async (act, extraQuery = '') => {
    const target = url + '/draw?case=' + (++navigationId) + extraQuery;
    await act('browser_navigate', { url: target });
    await act('browser_wait', { selector: '#board' });
    const guest = app.context().pages().find(page => page.url() === target);
    assert.ok(guest, 'draw fixture page exists');
    // Playwright cancels a dialog by itself when nobody listens, which would race Hero's answer.
    if (!watched.has(guest)) { watched.add(guest); guest.on('dialog', () => {}); }
    return guest;
  };
  const sharedAct = (name, args = {}) => call(name, { taskId, ...args });
  const state = guest => guest.evaluate(() => ({ strokes: window.strokes, brush: window.brush, result: window.result }));

  await test('draw_path reports canvasChanged for a short thin stroke on a large canvas', async () => {
    const guest = await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M290 104 L296 105' });
    assert.equal(res.canvasChanged, true);
    assert.equal(res.warning, undefined);
    assert.equal((await state(guest)).strokes, 1);
    assert.ok((await guest.evaluate(() => window.pixel(293, 104)))[3] > 0, 'the stroke is on the canvas');
  });

  await test('draw_path gives from/to in viewport pixels and again in canvas pixels', async () => {
    await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M10 20 L50 60' });
    assert.equal(res.coordinateSpace, 'viewport');
    const { x, y } = res.target.bounds;
    for (const [point, canvas, want] of [[res.from, res.fromCanvas, { x: 10, y: 20 }], [res.to, res.toCanvas, { x: 50, y: 60 }]]) {
      assert.ok(Math.abs(canvas.x - want.x) <= 1 && Math.abs(canvas.y - want.y) <= 1, JSON.stringify(canvas));
      assert.ok(Math.abs(point.x - x - canvas.x) <= 1 && Math.abs(point.y - y - canvas.y) <= 1);
    }
  });

  await test('draw_path color picks the button by its name, ignoring case', async () => {
    const guest = await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M100 100 L140 100', color: 'orange' });
    assert.deepEqual(res.applied, { color: 'orange' });
    const now = await state(guest);
    assert.equal(now.brush.color, '#ff8800');
    assert.equal(now.strokes, 1);
  });

  await test('draw_path tool picks the tool button', async () => {
    const guest = await open(sharedAct);
    await sharedAct('browser_draw_path', { svgPath: 'M100 100 L140 100', tool: 'Marker' });
    assert.equal((await state(guest)).brush.tool, 'marker');
  });

  await test('draw_path lineWidth sets the brush-size slider', async () => {
    const guest = await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M100 100 L140 100', lineWidth: 22 });
    assert.deepEqual(res.applied, { lineWidth: 22 });
    assert.equal(await guest.locator('#size').inputValue(), '22');
    assert.equal((await state(guest)).brush.width, 22);
  });

  await test('draw_path fails before drawing when the colour is missing or ambiguous', async () => {
    const guest = await open(sharedAct);
    await expectError('browser_draw_path', { svgPath: 'M100 100 L140 100', color: 'Teal' }, 'ELEMENT_NOT_FOUND', 'not_executed');
    await expectError('browser_draw_path', { svgPath: 'M100 100 L140 100', color: 'Dup' }, 'ELEMENT_AMBIGUOUS', 'not_executed');
    const now = await state(guest);
    assert.equal(now.strokes, 0, 'nothing was drawn');
    assert.equal(now.brush.color, '#000000', 'no colour was pressed');
  });

  await test('draw_path fill hatches the inside of a closed shape', async () => {
    const guest = await open(sharedAct);
    await sharedAct('browser_draw_path', { shapes: [{ type: 'circle', cx: 200, cy: 200, r: 40 }] });
    assert.equal((await guest.evaluate(() => window.pixel(200, 200)))[3], 0, 'an outline alone leaves the middle empty');
    const filled = await sharedAct('browser_draw_path', { shapes: [{ type: 'circle', cx: 500, cy: 200, r: 40 }], fill: true, fillSpacingPx: 3 });
    assert.ok(filled.fillStrokes > 0 && filled.strokes > filled.fillStrokes);
    assert.ok((await guest.evaluate(() => window.pixel(500, 200)))[3] > 0, 'the middle is filled');
  });

  await test('draw_path warns when fill finds no closed shape', async () => {
    await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M10 10 L100 10', fill: true });
    assert.equal(res.fillStrokes, undefined);
    assert.match(res.warning, /fill: true/);
  });

  await test('draw_path instant speed still draws every stroke', async () => {
    const guest = await open(sharedAct);
    const res = await sharedAct('browser_draw_path', { svgPath: 'M10 10 L200 10 M10 30 L200 30', speed: 'instant' });
    assert.equal(res.strokes, 2);
    assert.equal((await state(guest)).strokes, 2);
    assert.ok((await guest.evaluate(() => window.pixel(100, 10)))[3] > 0);
    assert.ok((await guest.evaluate(() => window.pixel(100, 30)))[3] > 0);
  });

  await test('draw_path returnPreview adds an image of the canvas, not of the whole page', async () => {
    await open(sharedAct);
    const result = await raw('browser_draw_path', { taskId, svgPath: 'M10 10 L60 60', returnPreview: true });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.equal(result.structuredContent.result.ok, true);
    const image = result.content.find(item => item.type === 'image');
    assert.ok(image && image.data.length > 100, 'an image block follows the text');
    const size = await app.evaluate(({ nativeImage }, data) => nativeImage.createFromBuffer(Buffer.from(data, 'base64')).getSize(), image.data);
    // The canvas is 787x417 (aspect 1.89) and the preview is capped at 640 wide.
    assert.ok(size.width <= 640 && Math.abs(size.width / size.height - 787 / 417) < 0.05, JSON.stringify(size));
  });

  await test('draw_path canvasChanged works on a CSS-scaled canvas', async () => {
    const guest = await open(sharedAct, '&scale=0.5');
    // The canvas shows at half size, so a CSS point (150, 52) is canvas pixel (300, 104).
    const res = await sharedAct('browser_draw_path', { svgPath: 'M150 52 L153 52' });
    assert.equal(res.canvasChanged, true);
    assert.equal(res.warning, undefined);
    assert.ok(await guest.evaluate(() => window.near(301, 104)) > 0, 'the stroke landed where the scaled mapping says');
  });

  await test('draw_path canvasChanged works on a canvas big enough to be checked around the stroke', async () => {
    const guest = await open(sharedAct, '&big=1');
    // 3000x1500 pixels shown 1000px wide: the CSS point (500, 100) is canvas pixel (1500, 300).
    const res = await sharedAct('browser_draw_path', { svgPath: 'M500 100 L503 100' });
    assert.equal(res.canvasChanged, true);
    assert.equal(res.warning, undefined);
    assert.ok(await guest.evaluate(() => window.near(1503, 300)) > 0, 'the stroke landed where the scaled mapping says');
  });

  await test('draw_path instant speed keeps a curve smooth', async () => {
    const guest = await open(sharedAct);
    await sharedAct('browser_draw_path', { shapes: [{ type: 'circle', cx: 400, cy: 208, r: 90 }], speed: 'instant' });
    const missing = await guest.evaluate(() => {
      const gaps = [];
      for (let i = 0; i < 24; i++) {
        const angle = (i / 24) * Math.PI * 2;
        const x = 400 + 90 * Math.cos(angle);
        const y = 208 + 90 * Math.sin(angle);
        if (window.near(x, y) === 0) gaps.push(i);
      }
      return gaps;
    });
    assert.deepEqual(missing, [], 'every sampled point of the circle was drawn, so it is not a coarse polygon');
  });

  await test('draw_path lineWidth leaves a slider alone when nothing says it sets the size', async () => {
    const guest = await open(sharedAct, '&nosize=1');
    await expectError('browser_draw_path', { svgPath: 'M100 100 L140 100', lineWidth: 20 }, 'ELEMENT_NOT_FOUND', 'not_executed');
    assert.equal(await guest.locator('#opacity').inputValue(), '4', 'the unlabeled slider was not touched');
    assert.equal((await state(guest)).strokes, 0);
  });

  await test('browser_type sets a range slider and reports a value it could not keep', async () => {
    const guest = await open(sharedAct);
    await sharedAct('browser_type', { selector: '#size', text: '30', clear: true });
    assert.equal(await guest.locator('#size').inputValue(), '30');
    assert.equal((await state(guest)).brush.width, 30, 'the input event reached the page');
    await sharedAct('browser_type', { selector: '#size', text: '30.0', clear: true });
    assert.equal(await guest.locator('#size').inputValue(), '30', '30.0 is kept as 30, which is not a rejection');
    await expectError('browser_type', { selector: '#size', text: 'abc', clear: true }, 'INPUT_VALUE_REJECTED');
  });

  await test('browser_type accepts values the browser normalises (colour case, date-time seconds)', async () => {
    const guest = await open(sharedAct);
    await sharedAct('browser_type', { selector: '#tint', text: '#FF8800', clear: true });
    assert.equal(await guest.locator('#tint').inputValue(), '#ff8800');
    await sharedAct('browser_type', { selector: '#when', text: '2026-11-08T10:30:00', clear: true });
    assert.equal(await guest.locator('#when').inputValue(), '2026-11-08T10:30');
    await expectError('browser_type', { selector: '#when', text: 'not a date', clear: true }, 'INPUT_VALUE_REJECTED');
  });

  await test('browser_observe calls a range input a slider', async () => {
    await open(sharedAct);
    const obs = await sharedAct('browser_observe', { format: 'both' });
    assert.ok(obs.elements.some(el => el.tag === 'input' && el.role === 'slider' && el.name === 'Brush size'));
  });

  await test('browser_observe query falls back from phrase to all words to any word', async () => {
    await open(sharedAct);
    const exact = await sharedAct('browser_observe', { query: 'Brush size', format: 'both' });
    assert.ok(exact.elements.length >= 1 && !/exact phrase|No element matched/.test(exact.text));
    const anyWord = await sharedAct('browser_observe', { query: 'canvas brush size clear undo colour paper', format: 'both' });
    assert.ok(anyWord.elements.length >= 1, 'a descriptive phrase no longer returns nothing');
    assert.match(anyWord.text, /No element contains the exact phrase/);
    const none = await sharedAct('browser_observe', { query: 'zzzz qqqq', format: 'both' });
    assert.equal(none.elements.length, 0);
    assert.match(none.text, /No element matched query/);
    // "to" used to match the role "button" of every button on the page.
    const stopWord = await sharedAct('browser_observe', { query: 'add to cart', format: 'both' });
    assert.equal(stopWord.elements.length, 0, 'short words and role names do not count as a match');
  });

  // The shared task ends here: the next cases need tasks with their own dialog policy.
  await call('browser_complete_task', { taskId });
  const withTask = async (args, run) => {
    const task = await call('browser_start_task', { profileId: 'default', ...args });
    const act = (name, input = {}) => call(name, { taskId: task.id, ...input });
    try { await run(act, task); }
    finally {
      const status = await call('browser_get_task_status', { taskId: task.id });
      if (['RUNNING', 'PAUSED'].includes(status.status)) await call('browser_complete_task', { taskId: task.id });
    }
  };

  await test('confirm() is cancelled by default and the result says so', async () => {
    await withTask({}, async act => {
      const guest = await open(act);
      const res = await act('browser_click', { selector: '#del' });
      assert.equal(res.dialog.type, 'confirm');
      assert.equal(res.dialog.action, 'dismissed');
      assert.equal((await state(guest)).result, 'kept');
    });
  });

  await test('confirm() is accepted only when the task asks for dialogPolicy accept', async () => {
    await withTask({ dialogPolicy: 'accept' }, async (act, task) => {
      assert.equal(task.dialogPolicy, 'accept');
      const guest = await open(act);
      const res = await act('browser_click', { selector: '#del' });
      assert.equal(res.dialog.action, 'accepted');
      assert.equal((await state(guest)).result, 'deleted');
    });
  });

  await test('alert() is always accepted', async () => {
    await withTask({}, async act => {
      const guest = await open(act);
      const res = await act('browser_click', { selector: '#say' });
      assert.equal(res.dialog.type, 'alert');
      assert.equal(res.dialog.action, 'accepted');
      assert.equal((await state(guest)).result, 'alerted');
    });
  });

  // Electron does not implement window.prompt(): it returns null and raises no dialog, so there
  // is nothing for the policy to answer. The fixture's "Ask" button stays to document that.

  await test('start_task activateProfile moves the window to the task profile', async () => {
    const created = await call('browser_create_profile', { name: 'Activate test' });
    await withTask({ profileId: created.profileId, activateProfile: true }, async act => {
      // Without activation this navigation fails with TASK_PROFILE_MISMATCH.
      await act('browser_navigate', { url: url + '/draw?case=activate' });
      await act('browser_wait', { selector: '#board' });
    });
    await withTask({ profileId: 'default', activateProfile: true }, async act => {
      await act('browser_navigate', { url: url + '/draw?case=back' });
      await act('browser_wait', { selector: '#board' });
    });
  });

  await test('request_human_intervention waitSeconds reports stillWaiting when nobody answers', async () => {
    await withTask({}, async (act, task) => {
      const started = Date.now();
      const res = await act('browser_request_human_intervention', { reason: 'test', message: 'test wait', waitSeconds: 2 });
      assert.equal(res.status, 'human_required');
      assert.equal(res.stillWaiting, true);
      assert.ok(res.resumeToken);
      assert.ok(Date.now() - started >= 1900, 'the call held for the wait');
      await call('browser_cancel_task', { taskId: task.id });
    });
  });

  await test('request_human_intervention waitSeconds returns ended when the task is cancelled', async () => {
    await withTask({}, async (act, task) => {
      const waiting = act('browser_request_human_intervention', { reason: 'test', message: 'test cancel', waitSeconds: 20 });
      await sleep(1200);
      await call('browser_cancel_task', { taskId: task.id });
      const res = await waiting;
      assert.equal(res.status, 'ended');
      assert.equal(res.taskStatus, 'CANCELLED');
    });
  });
};
