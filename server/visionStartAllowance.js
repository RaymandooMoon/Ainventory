// Keep the counter beyond log retention. Pending holds live only in the usage log.
export async function ensureVisionStartSchema(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS vision_start_allowances (
      user_id INTEGER PRIMARY KEY,
      used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // The last three follow one debit: which log row it is, how many answers are still on
  // their way (the first one and its free retries), and whether any of them arrived.
  for (const column of [
    'ai_usage_logs ADD COLUMN quota_bucket TEXT',
    'ai_quota_reservations ADD COLUMN start_log_id INTEGER',
    'ai_quota_reservations ADD COLUMN answers_open INTEGER NOT NULL DEFAULT 0',
    'ai_quota_reservations ADD COLUMN answered INTEGER NOT NULL DEFAULT 0',
  ]) {
    try {
      await db.exec(`ALTER TABLE ${column}`);
    } catch (err) {
      if (err?.code !== '42701' && !/duplicate column/i.test(String(err?.message))) throw err;
    }
  }
}

// An Apple sign-in may come without an address. The account then holds a made-up
// apple_<12 hex>@privaterelay.appleid.com, which is no verified e-mail, so Apple members
// qualify by their identity row alone and never by that address.
//
// Run under the garment_vision lock when seeding. The same query previews the
// balance without writes. Only pre-rollout logs have a NULL bucket, so a shop
// check or a Pro analysis never reduces a future registration balance.
export async function readStartAllowance(db, {
  userId, feature, tier, role, total, pendingCutoffIso, seedAt = null,
}) {
  if (!total || feature !== 'garment_vision' || tier !== 'free' ||
      ['admin', 'site_demo'].includes(role) || !/^[1-9]\d*$/.test(userId)) return null;
  const row = await db.prepare(`
    SELECT a.used,
      COALESCE(a.used, (
        SELECT COUNT(*) FROM garments g
        WHERE g.closet_owner NOT IN ('sample', ?)
          AND (g.owner_user_id = u.id OR (
            g.owner_user_id IS NULL AND g.closet_owner = u.default_closet
            AND NOT EXISTS (SELECT 1 FROM closets c WHERE c.closet_key = g.closet_owner AND c.closet_type = 'shared')
          ))
      )) AS garments,
      COALESCE(a.used, (
        SELECT COUNT(*) FROM ai_usage_logs
        WHERE user_id = ? AND feature = 'garment_vision' AND status = 'ok' AND quota_bucket IS NULL
      )) AS analyses,
      (SELECT COUNT(*) FROM ai_usage_logs
        WHERE user_id = ? AND feature = 'garment_vision' AND quota_bucket = 'start'
          AND status = 'pending' AND created_at >= ?) AS held
    FROM users u LEFT JOIN vision_start_allowances a ON a.user_id = u.id
    WHERE u.id = ? AND u.role NOT IN ('admin', 'site_demo') AND u.auth_provider <> 'onboarding_demo'
      AND ((u.auth_provider <> 'apple' AND NULLIF(u.verified_at, '') IS NOT NULL AND NULLIF(u.verification_hash, '') IS NOT NULL
            AND NULLIF(TRIM(u.email), '') IS NOT NULL)
        OR EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id
          AND i.email_verified = 1 AND NULLIF(TRIM(i.provider_email), '') IS NOT NULL
          AND NOT (i.provider = 'apple' AND i.provider_email LIKE 'apple!_____________@privaterelay.appleid.com' ESCAPE '!')))
  `).get(`wishlist_u${userId}`, userId, userId, pendingCutoffIso, Number(userId));
  if (!row) return null;
  const settled = Math.min(total, Math.max(Number(row.garments), Number(row.analyses)));
  if (seedAt && row.used == null) {
    await db.prepare(`INSERT INTO vision_start_allowances (user_id, used, created_at, updated_at)
      VALUES (?, ?, ?, ?)`).run(Number(userId), settled, seedAt, seedAt);
  }
  const used = Math.min(total, settled + Number(row.held));
  return { total, used, remaining: total - used };
}
