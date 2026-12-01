// Trusted internal orchestration only; not mounted on any HTTP Worker.
// No live deployment or credentials are supplied here. Cross-store revocation is not atomic.
export interface TesterRevocationDependencies {
  // Verifies a Firebase ID token and returns the uid it cryptographically proves, or null.
  // The actor identity is never taken from caller-supplied text (Task 7).
  verifyActorToken(idToken:string):Promise<string|null>;
  // Must verify current approved staging admin membership in a trusted store.
  authorizedAdmin(actorUid:string):Promise<boolean>;
  // Must establish a durable issuance freeze across all staging entrypoints.
  issuanceFrozen():Promise<boolean>;
  // Trusted staging-only adapter: atomically disable tester/uploader and remove
  // admin and withdrawal-reviewer membership (admin membership uses document existence).
  disableTesterAndRoles(targetUid:string):Promise<void>;
  // Independent trusted read-back; true only when every relevant grant is disabled.
  testerAndRolesDisabled(targetUid:string):Promise<boolean>;
  db:D1Database;
}
const uidPattern=/^[A-Za-z0-9_-]{1,128}$/;
export async function revokeStagingTester(actorIdToken:string,targetUid:string,deps:TesterRevocationDependencies):Promise<void>{
  if (typeof actorIdToken!=='string' || typeof targetUid!=='string' || !uidPattern.test(targetUid))
    throw new Error('Revocation unavailable');
  try {
    // Authenticate first: a bare UID string (or any unverifiable token) yields no actor.
    const actorUid=await deps.verifyActorToken(actorIdToken);
    if (typeof actorUid!=='string' || !uidPattern.test(actorUid) || actorUid===targetUid) throw new Error();
    if (await deps.authorizedAdmin(actorUid)!==true || await deps.issuanceFrozen()!==true) throw new Error();
    // Establish the D1 barrier before changing any Firestore membership. This survives
    // a process crash, an ambiguous Firestore commit, or a later failed revocation batch.
    // Persist a target-scoped recovery marker in the same D1 transaction as the barrier.
    // A later authorized retry can reconcile it without relying on process memory.
    const pendingId='revocation-pending:'+targetUid;
    const [barrier,pending] = await deps.db.batch([
      deps.db.prepare('UPDATE auth_epoch_state SET frozen=1, epoch=epoch+CASE WHEN frozen=0 THEN 1 ELSE 0 END, updated_at=? WHERE id=1').bind(Date.now()),
      deps.db.prepare(`INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at)
        SELECT ?, ?, ?, 'REVOCATION_PENDING', ? WHERE EXISTS (SELECT 1 FROM auth_epoch_state WHERE id=1 AND frozen=1)
        ON CONFLICT(event_id) DO UPDATE SET actor_uid=excluded.actor_uid, created_at=excluded.created_at
        WHERE provision_events.event_type='REVOCATION_PENDING' AND provision_events.target_uid=excluded.target_uid`).bind(pendingId,actorUid,targetUid,Date.now())
    ]);
    if (barrier?.success!==true || barrier.meta?.changes!==1 || pending?.success!==true || pending.meta?.changes!==1) throw new Error();
    if (await deps.issuanceFrozen()!==true) throw new Error();
    // Stop Firebase access, then revoke credentials while both stores stay frozen.
    await deps.disableTesterAndRoles(targetUid);
    if (await deps.testerAndRolesDisabled(targetUid)!==true || await deps.issuanceFrozen()!==true) throw new Error();
    // Recheck the initiating administrator before the D1 operation.
    if (await deps.verifyActorToken(actorIdToken)!==actorUid || await deps.authorizedAdmin(actorUid)!==true) throw new Error();
    const now=Date.now();
    const results=await deps.db.batch([
      deps.db.prepare('UPDATE provision_grants SET revoked_at=? WHERE revoked_at IS NULL AND (customer_id=? OR issued_by=?)').bind(now,targetUid,targetUid),
      deps.db.prepare('UPDATE provisioned_customer_credentials SET revoked_at=? WHERE revoked_at IS NULL AND (customer_id=? OR grant_id IN (SELECT grant_id FROM provision_grants WHERE issued_by=?))').bind(now,targetUid,targetUid),
      deps.db.prepare("INSERT INTO provision_events(event_id,actor_uid,target_uid,event_type,created_at) VALUES (?, ?, ?, 'REVOKED', ?)").bind(crypto.randomUUID(),actorUid,targetUid,now),
      deps.db.prepare('UPDATE auth_epoch_state SET frozen=1, updated_at=? WHERE id=1 AND frozen=1').bind(now)
    ]);
    if (results.length!==4 || results.some(r=>r.success!==true) || results[3].meta?.changes!==1) throw new Error();
    // On a partial failure keep ingress/issuance frozen and never re-enable tester.
    // A retry is safe for revocation timestamps; each confirmed retry has an audit event.
    if (await deps.testerAndRolesDisabled(targetUid)!==true || await deps.issuanceFrozen()!==true) throw new Error();
    const [cleared]=await deps.db.batch([
      deps.db.prepare("DELETE FROM provision_events WHERE event_id=? AND target_uid=? AND event_type='REVOCATION_PENDING' AND EXISTS (SELECT 1 FROM auth_epoch_state WHERE id=1 AND frozen=1)").bind(pendingId,targetUid)
    ]);
    if (cleared?.success!==true || cleared.meta?.changes!==1) throw new Error();
  } catch { throw new Error('Revocation unavailable'); }
}
