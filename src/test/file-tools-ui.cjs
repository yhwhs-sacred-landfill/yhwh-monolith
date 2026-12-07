const assert = require('node:assert/strict');

module.exports = async function fileTools(page, { mobile = false, screenshot } = {}) {
  const run = command => page.evaluate(command => window.YHWH.run(command), command);
  const tap = locator => mobile ? locator.tap() : locator.click();
  const testDir = await page.evaluate(async () => {
    const here = window.YHWH.active().cwd;
    const directory = `${here.replace(/\/$/, '')}/test file tools`;
    await window.yhwh.call('file:create', directory, true);
    for (const name of ['draft-a.md', 'draft-b.md']) {
      const file = `${directory}/${name}`;
      await window.yhwh.call('file:create', file, false);
      const version = (await window.yhwh.call('file:read', file)).modified;
      await window.yhwh.call('file:save', file, 'first line\nlabel: TODO\n', version);
    }
    await window.YHWH.newTab(directory);
    return directory;
  });
  for (const name of ['Nameless', 'Nameless 1']) {
    if (mobile) await tap(page.getByRole('button', { name: 'New file', exact: true }));
    else await page.keyboard.press('Control+n');
    await page.waitForFunction(name => window.YHWH.active().file?.name === name && window.YHWH.active().editor, name);
  }
  const files = page.getByRole('listbox', { name: 'Directory contents' });
  const row = name => files.getByRole('option', { name: new RegExp(name.replace('.', '\\.')) });
  await run('focus-files');
  await row('draft-a.md').waitFor();
  assert.equal(await page.locator('#location').isVisible(), false);

  if (mobile) {
    await tap(page.getByRole('button', { name: 'Open menu' }));
    await tap(page.getByRole('button', { name: 'grep · Search files' }));
  } else await tap(page.getByRole('button', { name: 'grep', exact: true }));

  const grep = page.locator('.file-tool[aria-label="grep search"]');
  await grep.getByRole('combobox', { name: 'Search in' }).selectOption('path');
  await tap(grep.getByText('find filters', { exact: true }));
  await grep.getByLabel('Extension').fill('md');
  await tap(grep.getByRole('button', { name: 'Search', exact: true }));
  await grep.getByRole('status').filter({ hasText: '2 matches' }).waitFor();
  await tap(grep.getByRole('button', { name: 'Select in Files' }));
  await tap(row('draft-a.md'));
  if (mobile) {
    await tap(page.getByRole('button', { name: 'Done selecting' }));
  } else {
    assert.equal(await grep.getByRole('combobox', { name: 'Scope' }).inputValue(), 'selection');
  }
  await grep.getByRole('combobox', { name: 'Search in' }).selectOption('contents');
  await grep.getByRole('textbox', { name: 'Regular expression' }).fill('(?<=label: )TODO');
  await tap(grep.getByRole('button', { name: 'Search', exact: true }));
  await grep.getByRole('status').filter({ hasText: '1 match' }).waitFor();
  await tap(grep.getByRole('button', { name: /draft-a\.md:2/ }));
  await page.waitForFunction(() => {
    const { editor, file } = window.YHWH.active();
    return file?.name === 'draft-a.md' && editor?.state.doc.lineAt(editor.state.selection.main.head).number === 2;
  });

  if (mobile) {
    await tap(page.getByRole('button', { name: 'Open menu' }));
    await tap(page.getByRole('button', { name: 'sed · Rename files' }));
    await tap(page.getByRole('button', { name: 'Select in Files' }));
    if (await row('draft-a.md').getAttribute('aria-selected') === 'false') await tap(row('draft-a.md'));
    await tap(row('draft-b.md'));
    await tap(page.getByRole('button', { name: 'Done selecting' }));
  } else {
    await row('draft-a.md').click();
    await row('draft-b.md').click({ modifiers: ['Control'] });
    await page.keyboard.press('F2');
  }
  const sed = page.locator('.file-tool[aria-label="sed rename"]');
  await sed.getByRole('textbox', { name: 'Regex' }).fill('^draft-');
  await sed.getByRole('textbox', { name: 'Replace with' }).fill('final-');
  const rename = sed.getByRole('button', { name: 'Rename', exact: true });
  await sed.getByRole('cell', { name: 'final-a.md' }).waitFor();
  await sed.getByRole('textbox', { name: 'Replace with' }).press('Enter');
  assert.equal(await page.evaluate(async dir => (await window.yhwh.call('path:stat', `${dir}/draft-a.md`)).directory, testDir), false);
  if (screenshot) await page.screenshot({ path: screenshot });
  await tap(rename);
  await sed.getByRole('status').filter({ hasText: /Renamed 2/ }).waitFor();
  for (const name of ['final-a.md', 'final-b.md']) {
    assert.match(await page.evaluate(path => window.yhwh.call('file:read', path).then(file => file.content), `${testDir}/${name}`), /label: TODO/);
  }
};
