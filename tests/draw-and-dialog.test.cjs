// Pure logic behind dialog answers, canvas fill and redirect-link cleanup. The matching
// end-to-end cases live in tests/reliability/draw-and-dialog.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { shouldAcceptDialog } = require('../dist/main/page-exec');
const { hatchFill, isClosedStroke } = require('../dist/main/draw-fill');
const { htmlToMarkdown, unwrapRedirect } = require('../dist/main/html-to-markdown');
const { ProfileManager } = require('../dist/main/profile-manager');
const { TaskManager } = require('../dist/main/task-manager');

test('alert and beforeunload are always accepted, confirm and prompt follow the policy', () => {
  for (const policy of ['accept', 'dismiss']) {
    assert.equal(shouldAcceptDialog('alert', policy), true, 'alert has only OK');
    assert.equal(shouldAcceptDialog('beforeunload', policy), true, 'a navigation the agent asked for must not stay stuck');
  }
  assert.equal(shouldAcceptDialog('confirm', 'dismiss'), false);
  assert.equal(shouldAcceptDialog('prompt', 'dismiss'), false);
  assert.equal(shouldAcceptDialog('confirm', 'accept'), true);
  assert.equal(shouldAcceptDialog('prompt', 'accept'), true);
  assert.equal(shouldAcceptDialog('dialog', 'accept'), false, 'an unknown dialog type is cancelled');
});

test('a running task confirms questions only when it opts in; otherwise the person answers', () => {
  const profiles = new ProfileManager(mkdtempSync(path.join(os.tmpdir(), 'hero-dialog-policy-')));
  const tasks = new TaskManager(profiles);
  try {
    const profileId = profiles.activeProfileId;
    assert.equal(tasks.getDialogPolicy(profileId), 'manual', 'no task owns the profile: a person is using the window');
    const plain = tasks.createTask(profileId);
    assert.equal(tasks.getDialogPolicy(profileId), 'dismiss', 'a running task cancels a confirm by default');
    tasks.completeTask(plain.id);
    assert.equal(tasks.getDialogPolicy(profileId), 'manual', 'a finished task no longer owns the profile');

    const opted = tasks.createTask(profileId, undefined, 600, 1800, { dialogPolicy: 'accept' });
    assert.equal(opted.dialogPolicy, 'accept');
    assert.equal(tasks.getDialogPolicy(profileId), 'accept');

    // A paused task keeps the profile lock, but the person is back in charge of the window.
    tasks.pauseTask(opted.id);
    assert.equal(tasks.getDialogPolicy(profileId), 'manual', 'paused: never accept on the person\'s behalf');
    tasks.resumeTask(opted.id);
    assert.equal(tasks.getDialogPolicy(profileId), 'accept');

    tasks.requestHumanIntervention(opted.id, { reason: 'captcha', message: 'solve it' });
    assert.equal(tasks.getDialogPolicy(profileId), 'manual', 'waiting for a person: their own dialogs are theirs');
    tasks.cancelTask(opted.id);

    const readOnlyTask = tasks.createTask(profileId, undefined, 600, 1800, { readOnly: true, dialogPolicy: 'accept' });
    assert.equal(tasks.getDialogPolicy(profileId), 'dismiss', 'a read-only task never accepts');
    tasks.completeTask(readOnlyTask.id);

    profiles.setReadOnly(profileId, true);
    const onReadOnlyProfile = tasks.createTask(profileId, undefined, 600, 1800, { readOnly: false, dialogPolicy: 'accept' });
    assert.equal(tasks.getDialogPolicy(profileId), 'dismiss', 'a read-only profile never accepts, whatever the task asked');
    tasks.completeTask(onReadOnlyProfile.id);
  } finally {
    tasks.dispose();
  }
});

const square = (x, y, size) => [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }, { x, y },
];

test('hatchFill fills the inside of a closed shape with horizontal lines', () => {
  const lines = hatchFill([square(0, 0, 10)], 2);
  assert.deepEqual(lines.map(line => line[0].y), [1, 3, 5, 7, 9]);
  for (const line of lines) {
    assert.equal(line.length, 2);
    assert.deepEqual([line[0].x, line[1].x], [0, 10]);
    assert.equal(line[0].y, line[1].y);
  }
});

test('hatchFill ignores open strokes and treats a ring as hollow (even-odd) only per shape', () => {
  assert.deepEqual(hatchFill([[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]], 2), [], 'open path is not filled');
  assert.equal(isClosedStroke(square(0, 0, 10), 2), true);
  assert.equal(isClosedStroke([{ x: 0, y: 0 }, { x: 5, y: 5 }], 2), false);
  const two = hatchFill([square(0, 0, 10), square(100, 0, 10)], 5);
  assert.equal(two.length, 4, 'each closed shape is filled on its own');
});

test('hatchFill widens the spacing instead of exceeding maxStrokes', () => {
  const lines = hatchFill([square(0, 0, 1000)], 1, 50);
  assert.ok(lines.length > 0 && lines.length <= 50, 'got ' + lines.length);
  // Many small shapes: the cap counts every line segment, not the rows of one shape.
  const many = Array.from({ length: 40 }, (_, i) => square(i * 30, 0, 20));
  const capped = hatchFill(many, 1, 100);
  assert.ok(capped.length > 0 && capped.length <= 100, 'got ' + capped.length);
});

test('unwrapRedirect shows the target of social tracking links and leaves other links alone', () => {
  assert.equal(
    unwrapRedirect('https://l.threads.com/?u=https%3A%2F%2Fwww.alfredscholar.com%2F&e=AUAkro2zF3C_t4Qg'),
    'https://www.alfredscholar.com/',
  );
  assert.equal(unwrapRedirect('https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&h=zzz'), 'https://example.com/a?b=1');
  assert.equal(unwrapRedirect('https://www.google.com/url?q=https%3A%2F%2Fexample.org%2F&sa=U'), 'https://example.org/');
  assert.equal(unwrapRedirect('https://www.google.co.id/url?q=https%3A%2F%2Fexample.net%2F'), 'https://example.net/');
  const lookalike = 'https://google.attacker.com/url?q=https%3A%2F%2Fbank.example%2F';
  assert.equal(unwrapRedirect(lookalike), lookalike, 'a look-alike host is not Google');
  const lookalike2 = 'https://google.com.evil.test/url?q=https%3A%2F%2Fbank.example%2F';
  assert.equal(unwrapRedirect(lookalike2), lookalike2);
  assert.equal(unwrapRedirect('https://l.threads.com/?u=javascript%3Aalert(1)'), 'https://l.threads.com/?u=javascript%3Aalert(1)', 'only http(s) targets are unwrapped');
  assert.equal(unwrapRedirect('https://example.com/?u=https%3A%2F%2Fother.test%2F'), 'https://example.com/?u=https%3A%2F%2Fother.test%2F', 'unknown host is untouched');
  assert.equal(unwrapRedirect('not a url'), 'not a url');
});

test('read_text lists the redirect target, not the tracking link', () => {
  const html = '<body><p><a href="https://l.threads.com/?u=https%3A%2F%2Fwww.alfredscholar.com%2F&e=TOKEN">alfredscholar.com</a></p></body>';
  const { markdown } = htmlToMarkdown(html, { baseUrl: 'https://www.threads.com/' });
  assert.ok(markdown.includes('https://www.alfredscholar.com/'), markdown);
  assert.ok(!markdown.includes('TOKEN') && !markdown.includes('l.threads.com'), markdown);
});
