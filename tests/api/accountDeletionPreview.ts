import assert from 'node:assert/strict';

export async function deletionPreview(baseUrl: string, token: string) {
  const response = await fetch(`${baseUrl}/api/auth/account/deletion-preview`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  const preview = (await response.json()) as {
    userId: number;
    garmentCount: number;
    closets: Array<{ name: string; garmentCount: number }>;
    confirmation: string;
  };
  assert.ok(preview.confirmation);
  return preview;
}

export async function deletionBody(baseUrl: string, token: string) {
  const { confirmation } = await deletionPreview(baseUrl, token);
  return { confirmPermanentDelete: true, confirmation };
}
