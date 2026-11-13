const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin, localDate } = require('./helpers');

const SHOTS = process.env.BOARD_SHOTS; // optional: directory to save review screenshots

test('member works a task board: lists, cards, details, drag and drop, time, archive', async ({ page }) => {
  const env = await createOrg();
  await uiLogin(page, env.member.user.email);

  // Board index: one board per project
  await page.getByRole('link', { name: 'Boards' }).click();
  const tiles = page.getByRole('list', { name: 'Boards' });
  await expect(tiles).toContainText('Website Redesign');
  await expect(tiles).toContainText('Mobile App');
  await tiles.getByRole('listitem').filter({ hasText: 'Website Redesign' }).click();

  // A new board starts with three lists
  const todo = page.getByRole('region', { name: 'List To do' });
  const doing = page.getByRole('region', { name: 'List In progress' });
  await expect(todo).toBeVisible();
  await expect(doing).toBeVisible();
  await expect(page.getByRole('region', { name: 'List Done' })).toBeVisible();

  // Add cards and a list
  await todo.getByRole('button', { name: '+ Add a card' }).click();
  await todo.getByLabel('Card title').fill('Design login page');
  await todo.getByLabel('Card title').press('Enter');
  await todo.getByLabel('Card title').fill('Write API docs');
  await todo.getByLabel('Card title').press('Enter');
  await expect(todo.getByRole('button', { name: /^Card / })).toHaveCount(2);
  await page.getByRole('button', { name: '+ Add another list' }).click();
  await page.getByLabel('New list name').fill('Review');
  await page.getByLabel('New list name').press('Enter');
  await expect(page.getByRole('region', { name: 'List Review' })).toBeVisible();

  // Card details
  await todo.getByRole('button', { name: 'Card Design login page' }).click();
  const dialog = page.getByRole('dialog', { name: 'Card' });
  await dialog.getByRole('button', { name: 'Add a more detailed description…' }).click();
  // WYSIWYG description: bold text and a bullet list
  const editor = dialog.getByRole('textbox', { name: 'Description' });
  await editor.click();
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.type('Use the new brand colours.');
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Bullet list' }).click();
  await page.keyboard.type('Logo');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Buttons');
  if (process.env.BOARD_SHOTS) await page.screenshot({ path: `${process.env.BOARD_SHOTS}/editor.png` });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const description = dialog.getByRole('button', { name: 'Edit description' });
  await expect(description.locator('strong')).toHaveText('Use the new brand colours.');
  await expect(description.locator('ul > li')).toHaveText(['Logo', 'Buttons']);
  await page.reload();
  await expect(dialog.getByRole('button', { name: 'Edit description' }).locator('ul > li')).toHaveText(['Logo', 'Buttons']);

  await dialog.getByRole('button', { name: '+ Members' }).click();
  await dialog.getByRole('group', { name: 'Card members' }).getByLabel('Budi Santoso (you)').check();
  await dialog.getByRole('button', { name: '+ Labels' }).click();
  const labels = dialog.getByRole('group', { name: 'Card labels' });
  await labels.getByLabel('New label name').fill('Urgent');
  await labels.getByRole('button', { name: 'Create label' }).click();
  await labels.getByRole('checkbox', { name: 'Label Urgent' }).check();
  await dialog.getByRole('button', { name: '+ Labels' }).click();

  const tomorrow = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  await dialog.getByLabel('Due date', { exact: true }).fill(`${localDate(tomorrow)}T17:00`);
  await expect(dialog.getByText('Upcoming')).toBeVisible();

  await dialog.getByRole('button', { name: '☑ Checklist' }).click();
  const checklist = dialog.getByRole('region', { name: 'Checklist Checklist' });
  await checklist.getByLabel('Add an item to Checklist').fill('Wireframe');
  await checklist.getByLabel('Add an item to Checklist').press('Enter');
  await checklist.getByLabel('Add an item to Checklist').fill('Review with client');
  await checklist.getByLabel('Add an item to Checklist').press('Enter');
  await checklist.getByRole('checkbox', { name: 'Wireframe' }).check();
  await expect(checklist.getByRole('progressbar')).toContainText('50%');

  await dialog.getByLabel('Write a comment').fill('First draft is up');
  await dialog.getByRole('button', { name: 'Save comment' }).click();
  await expect(dialog.getByRole('list', { name: 'Comments and activity' })).toContainText('First draft is up');
  await dialog.getByRole('button', { name: 'Show activity' }).click();
  await expect(dialog.getByRole('list', { name: 'Comments and activity' })).toContainText('added this card to To do');

  // Log time against the card (auto-approved by default)
  await dialog.getByRole('button', { name: '+ Log time' }).click();
  const time = page.getByRole('dialog', { name: 'Add manual time' });
  await expect(time.getByLabel('Card')).toHaveValue('Design login page');
  await time.getByLabel('Date').fill(localDate(new Date(Date.now() - 24 * 3600 * 1000)));
  await time.getByLabel('Start').fill('09:00');
  await time.getByLabel('End').fill('10:30');
  await time.getByLabel('Reason / note').fill('Login page mockups');
  await time.getByRole('button', { name: 'Save time' }).click();
  await expect(time).toBeHidden();
  await expect(dialog.getByTestId('card-time')).toHaveText('1h 30m');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card.png` });
  await dialog.getByRole('button', { name: 'Close' }).click();

  // The card front summarises it
  const card = page.getByRole('button', { name: 'Card Design login page' });
  await expect(card).toContainText('Urgent');
  await expect(card).toContainText('1/2');
  await expect(card).toContainText('1h 30m');
  await expect(card).toContainText('BS');

  // Drag the card to another list
  await card.dragTo(doing);
  await expect(doing.getByRole('button', { name: 'Card Design login page' })).toBeVisible();
  await expect(todo.getByRole('button', { name: /^Card / })).toHaveCount(1);
  await page.reload();
  await expect(doing.getByRole('button', { name: 'Card Design login page' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/board.png` });

  // Filter and search
  await page.getByLabel('Search cards').fill('docs');
  await expect(page.getByRole('button', { name: /^Card / })).toHaveCount(1);
  await page.getByLabel('Search cards').fill('');
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByRole('region', { name: 'Filters' }).getByRole('button', { name: 'Assigned to me' }).click();
  await expect(page.getByRole('button', { name: /^Card / })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Card Design login page' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // Calendar view shows the due date
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Calendar' }).click();
  if (tomorrow.getMonth() !== new Date().getMonth()) await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByRole('gridcell', { name: localDate(tomorrow) })).toContainText('Design login page');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/calendar.png` });
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Board', exact: true }).click();

  // Archive and restore a card
  await page.getByRole('button', { name: 'Card Write API docs' }).click();
  await dialog.getByRole('button', { name: 'Archive card' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Card Write API docs' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const archive = page.getByRole('dialog', { name: 'Archive' });
  await archive.getByRole('list', { name: 'Archived cards' }).getByRole('button', { name: 'Restore' }).click();
  await archive.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Card Write API docs' })).toBeVisible();

  // The logged time shows on the timeline with its card, and counts in reports
  await page.goto(`/timeline?date=${localDate(new Date(Date.now() - 24 * 3600 * 1000))}`);
  await expect(page.getByTestId('timeline-total')).toHaveText('1h 30m');
  await expect(page.getByRole('table', { name: 'Time entries' })).toContainText('Design login page');

  // Board index reflects the work
  await page.getByRole('link', { name: 'Boards' }).click();
  await expect(tiles.getByRole('listitem').filter({ hasText: 'Website Redesign' })).toContainText('1 assigned to you');
});

test('boards are shared inside an organization and invisible outside it', async ({ page }) => {
  const env = await createOrg();
  const other = await createOrg();
  const board = await call('GET', `/boards/${env.projects.mobile.id}`, { token: env.owner.token });
  await call('POST', `/lists/${board.lists[0].id}/cards`, { token: env.owner.token, body: { title: 'Ship beta build' } });

  await uiLogin(page, env.member.user.email);
  await page.goto(`/boards/${env.projects.mobile.id}`);
  await expect(page.getByRole('button', { name: 'Card Ship beta build' })).toBeVisible();

  await page.goto(`/boards/${other.projects.mobile.id}`);
  await expect(page.getByRole('alert')).toHaveText('Board not found');
});
