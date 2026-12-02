export interface FcmNotificationPayload {
  message: {
    token?: string;
    notification: {
      title: string;
      body: string;
    };
    data: {
      reference: string;
      status: string;
      type: string;
      amount: string;
    };
  };
}

export async function registerFcmToken(
  db: D1Database,
  ownerUid: string,
  token: string,
  platform = 'android',
  now = Date.now()
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO fcm_tokens (owner_uid, token, platform, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_uid, token) DO UPDATE SET
         platform = excluded.platform,
         updated_at = excluded.updated_at`
    )
    .bind(ownerUid, token, platform, now)
    .run();
}

export async function getFcmTokensForOwner(
  db: D1Database,
  ownerUid: string
): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT token FROM fcm_tokens WHERE owner_uid = ? ORDER BY updated_at DESC LIMIT 10')
    .bind(ownerUid)
    .all<{ token: string }>();
  return results.map((r) => r.token);
}

export function buildFcmNotificationPayload(
  reference: string,
  status: string,
  type: string,
  amount: number,
  token?: string
): FcmNotificationPayload {
  const formattedAmount = `LKR ${amount.toLocaleString('en-US')}`;
  const normalizedStatus = status.toUpperCase();
  let title = `Fast Cash: ${reference}`;
  let body = `${type} (${formattedAmount}) status updated to ${normalizedStatus}.`;

  if (normalizedStatus === 'PROCESSING') {
    title = `Processing: ${reference}`;
    body = `Your ${type.toLowerCase()} of ${formattedAmount} is now being processed by an agent.`;
  } else if (normalizedStatus === 'COMPLETED') {
    title = `Completed: ${reference}`;
    body = `Your ${type.toLowerCase()} of ${formattedAmount} has been completed.`;
  } else if (normalizedStatus === 'REJECTED') {
    title = `Action Required: ${reference}`;
    body = `Your ${type.toLowerCase()} of ${formattedAmount} was rejected. Open the app for details.`;
  }

  return {
    message: {
      ...(token ? { token } : {}),
      notification: { title, body },
      data: {
        reference,
        status: normalizedStatus,
        type: type.toUpperCase(),
        amount: String(amount)
      }
    }
  };
}
