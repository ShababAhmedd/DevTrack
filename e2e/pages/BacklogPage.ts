import {
  expect,
  type Locator,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';

// A request that saves a move.
export const isRank = (r: Request) =>
  r.method() === 'POST' && r.url().endsWith('/backlog/rank');

// Page object for /projects/:key/backlog.
export class BacklogPage {
  readonly page: Page;
  readonly table: Locator;
  readonly rows: Locator;
  readonly keyLinks: Locator;
  readonly error: Locator;
  readonly archivedNotice: Locator;
  readonly moveButtons: Locator;
  readonly loadMoreButton: Locator;
  readonly loadingButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.table = page.getByRole('table');
    this.rows = this.table.locator('tbody tr');
    this.keyLinks = this.rows.getByRole('link');
    this.error = page.getByRole('alert');
    this.archivedNotice = page.getByText(
      'This project is archived and read-only.',
    );
    this.moveButtons = page.getByRole('button', {
      name: /^Move .+ (up|down)$/,
    });
    this.loadMoreButton = page.getByRole('button', {
      name: /^(Load more|Loading\.\.\.)$/,
    });
    this.loadingButton = page.getByRole('button', { name: 'Loading...' });
  }

  async goto(projectKey: string) {
    await this.page.goto(`/projects/${projectKey}/backlog`);
    await expect(this.table).toBeVisible();
  }

  async reload() {
    await this.page.reload();
    await expect(this.table).toBeVisible();
  }

  row(key: string) {
    return this.rows.filter({
      has: this.page.getByRole('link', { name: key, exact: true }),
    });
  }

  moveUp(key: string) {
    return this.page.getByRole('button', { name: `Move ${key} up` });
  }

  moveDown(key: string) {
    return this.page.getByRole('button', { name: `Move ${key} down` });
  }

  async expectOrder(keys: string[], message?: string) {
    await expect(this.keyLinks, message).toHaveText(keys);
  }

  async loadMore() {
    await this.loadMoreButton.click();
    await expect(this.loadingButton).toHaveCount(0);
  }

  // A real drag with the mouse, taking the row by its title or by its key link.
  async drag(key: string, ontoKey: string, by: 'title' | 'key' = 'title') {
    const title = (k: string) =>
      this.row(k)
        .locator('td')
        .filter({
          hasText: /^Backlog item/,
        });
    const source = by === 'key' ? this.row(key).getByRole('link') : title(key);
    await source.dragTo(title(ontoKey));
  }

  // Does `action` send a move request? Listens before the action, waits 3s at most.
  async sendsRank(action: () => Promise<void>): Promise<boolean> {
    const seen = this.page.waitForRequest(isRank, { timeout: 3_000 }).then(
      () => true,
      () => false,
    );
    await action();
    return seen;
  }

  // Does `action`, and waits until the move is answered and the page has settled.
  async saved(action: () => Promise<void>): Promise<Response> {
    const answer = this.page.waitForResponse((r) => isRank(r.request()));
    await action();
    const response = await answer;
    await expect(this.table).toHaveAttribute('aria-busy', 'false');
    return response;
  }
}
