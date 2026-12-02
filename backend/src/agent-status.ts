export interface LiveAgentStatus {
  online: boolean;
  estimatedMinutes: number;
  queueDepth: number;
  activeAgents: number;
  updatedAt: number;
}

export async function computeLiveAgentStatus(
  db?: D1Database,
  now = Date.now()
): Promise<LiveAgentStatus> {
  if (!db) {
    return {
      online: true,
      estimatedMinutes: 8,
      queueDepth: 0,
      activeAgents: 2,
      updatedAt: now
    };
  }

  let online = true;
  let baseMinutes = 8;
  let activeAgents = 2;
  let updatedAt = now;

  try {
    const row = await db
      .prepare('SELECT is_online, estimated_minutes, active_agents, updated_at FROM agent_status WHERE id = 1')
      .first<{ is_online: number; estimated_minutes: number; active_agents: number; updated_at: number }>();
    if (row) {
      online = row.is_online === 1;
      baseMinutes = Math.max(3, Math.min(45, row.estimated_minutes));
      activeAgents = Math.max(0, row.active_agents);
      updatedAt = row.updated_at || now;
    }
  } catch {
    // Table may not exist in older local test schemas; fall back to safe defaults.
  }

  let queueDepth = 0;
  try {
    const queueRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ('PENDING', 'PROCESSING')")
      .first<{ cnt: number }>();
    queueDepth = Number(queueRow?.cnt ?? 0);
  } catch {
    queueDepth = 0;
  }

  const perItemPenalty = activeAgents > 1 ? 1 : 2;
  const estimatedMinutes = online
    ? Math.max(3, Math.min(45, baseMinutes + queueDepth * perItemPenalty))
    : Math.max(30, baseMinutes);

  return {
    online,
    estimatedMinutes,
    queueDepth,
    activeAgents,
    updatedAt
  };
}
