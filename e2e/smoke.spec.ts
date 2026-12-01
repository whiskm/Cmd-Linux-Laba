import { expect, test, type Page } from '@playwright/test';

const screen = (p: Page) => p.evaluate(() => [...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).join('\n'));

async function run(p: Page, cmd: string) {
  await p.keyboard.type(cmd);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(100);
}

test('terminal runs commands, nano and vim save files', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'клавиатурный ввод проверяется на десктопе');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/terminal');
  await page.click('.term-host');
  await run(page, 'mkdir -pv lab/a/b');
  await expect.poll(() => screen(page)).toContain("created directory 'lab/a/b'");

  await run(page, 'nano lab/n.txt');
  await page.waitForSelector('.editor.nano textarea:focus');
  await page.keyboard.type('Hello nano');
  await page.keyboard.press('Control+o');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+x');
  await run(page, 'cat lab/n.txt');
  await expect.poll(() => screen(page)).toContain('Hello nano');

  await run(page, 'vim lab/v.txt');
  await page.waitForSelector('.editor.vim textarea:focus');
  await page.keyboard.press('i');
  await page.keyboard.type('Hello vim');
  await page.keyboard.press('Escape');
  await page.keyboard.type(':wq');
  await page.keyboard.press('Enter');
  await run(page, 'cat lab/v.txt');
  await expect.poll(() => screen(page)).toContain('Hello vim');
  expect(errors).toEqual([]);
});

test('exam by code: hint solves a task, result is saved to stats', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'клавиатурный ввод проверяется на десктопе');
  await page.goto('/#/exam');
  await page.fill('.code-form input', 'SMOKE1-5-1-1');
  await page.click('.code-form button');
  for (let i = 0; i < 5; i++) {
    await page.click('.task-actions button:has-text("Подсказка")');
    const hint = (await page.textContent('.task-hint code'))!.trim();
    await page.click('.exam-term .term-host');
    await run(page, hint);
  }
  await expect(page.locator('.result-line').first()).toContainText('Выполнено 5 из 5');
  await page.goto('/#/stats');
  await expect(page.locator('.tiles')).toContainText('100%');
});

test('every tab renders without horizontal scroll', async ({ page }) => {
  for (const tab of ['terminal', 'exam', 'docs/mkdir', 'docs/cheatsheet', 'stats', 'settings']) {
    await page.goto('/#/' + tab);
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, tab).toBeLessThanOrEqual(0);
  }
});
