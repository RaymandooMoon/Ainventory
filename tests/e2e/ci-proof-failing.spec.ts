import { expect, test } from '@playwright/test';

test('temporary: this screen test fails on purpose, to see that nothing is deployed then', async () => {
  expect(1).toBe(2);
});
