const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_uid_123";
const BOB_UID = "bob_uid_456";
const ADMIN_UID = "lakmal_admin_789";
const ADMIN_EMAIL = "admin@example.invalid";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  if (PROJECT_ID !== "demo-fastcash-audit" || emulatorHost !== "127.0.0.1" || emulatorPort !== 18085) {
    throw new Error("Rules tests require the dedicated local demo emulator");
  }
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated users cannot read or write any collection", async () => {
  const unauth = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauth.collection("transactions").get());
  await assertFails(
    unauth.collection("transactions").doc("tx_1").set({
      userId: ALICE_UID,
      reference: "TXN-1001",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 5000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(unauth.collection("app_config").doc("settings").get());
});

test("Player can create PENDING deposit and withdrawal, read own transactions, and cannot self-approve", async () => {
  const alice = testEnv.authenticatedContext(ALICE_UID, {
    email: "alice@example.com",
    email_verified: true,
  }).firestore();
  const now = new Date(Date.now() - 2000);

  // Valid deposit create (Kotlin-aligned map, no id field)
  await assertSucceeds(
    alice.collection("transactions").doc("tx_dep_1").set({
      userId: ALICE_UID,
      userEmail: "alice@example.com",
      userName: "Alice",
      reference: "TXN-DEPOSIT1",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 25000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      agentAccountLabel: "Test bank account",
      agentAccountNumber: "000000000001",
      receiptKey: "PB-99812",
      createdAt: now,
      updatedAt: now,
    })
  );

  // Standard withdrawal succeeds when no active encryption key is configured
  await assertSucceeds(
    alice.collection("transactions").doc("tx_wdr_1").set({
      userId: ALICE_UID,
      reference: "TXN-WITHDR1",
      type: "WITHDRAWAL",
      status: "PENDING",
      amount: 15000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank payout",
      securityCode: "TEST_CODE_ONLY",
      bank: "Sampath Bank",
      accountNumber: "000000000002",
      accountName: "Test Account Holder",
      contactNumber: "0000000000",
      createdAt: now,
      updatedAt: now,
    })
  );

  // Filtered query succeeds; unfiltered list query fails for non-admin
  await assertSucceeds(
    alice.collection("transactions").where("userId", "==", ALICE_UID).get()
  );
  await assertFails(alice.collection("transactions").get());

  // Player cannot create already COMPLETED deposit
  await assertFails(
    alice.collection("transactions").doc("tx_dep_cheat").set({
      userId: ALICE_UID,
      reference: "TXN-CHEAT",
      type: "DEPOSIT",
      status: "COMPLETED",
      amount: 25000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: now,
      updatedAt: now,
    })
  );

  // Player cannot update status to COMPLETED
  await assertFails(
    alice.collection("transactions").doc("tx_dep_1").update({
      status: "COMPLETED",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Ghost field rejected on create
  await assertFails(
    alice.collection("transactions").doc("tx_dep_ghost").set({
      userId: ALICE_UID,
      reference: "TXN-GHOST",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 5000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    })
  );

  // Tampered future timestamp rejected
  await assertFails(
    alice.collection("transactions").doc("tx_dep_future").set({
      userId: ALICE_UID,
      reference: "TXN-FUTURE",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 5000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );

  // Deposit with valid compressed slipImageBase64 succeeds
  await assertSucceeds(
    alice.collection("transactions").doc("tx_dep_slip").set({
      userId: ALICE_UID,
      reference: "TXN-SLIP01",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 10000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      slipImageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/",
      createdAt: now,
      updatedAt: now,
    })
  );

  // Oversized slipImageBase64 (> 350000 chars) rejected
  await assertFails(
    alice.collection("transactions").doc("tx_dep_bigslip").set({
      userId: ALICE_UID,
      reference: "TXN-BIGSLIP",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 10000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      slipImageBase64: "A".repeat(360000),
      createdAt: now,
      updatedAt: now,
    })
  );
});

test("Cross-user isolation: Bob cannot read Alice's transactions or notifications", async () => {
  const now = new Date(Date.now() - 5000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("transactions").doc("alice_tx").set({
      userId: ALICE_UID,
      reference: "TXN-ALICE1",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 10000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: now,
      updatedAt: now,
    });
    await db.collection("users").doc(ALICE_UID).collection("notifications").doc("notif_1").set({
      title: "Request Submitted",
      message: "TXN-ALICE1 submitted",
      type: "SUBMITTED",
      transactionRef: "TXN-ALICE1",
      read: false,
      createdAt: now,
    });
  });

  const bob = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bob.collection("transactions").doc("alice_tx").get());
  await assertFails(
    bob.collection("transactions").where("userId", "==", ALICE_UID).get()
  );
  await assertFails(
    bob.collection("users").doc(ALICE_UID).collection("notifications").get()
  );
  await assertFails(
    bob.collection("users").doc(ALICE_UID).collection("notifications").doc("notif_1").update({
      read: true,
    })
  );
});

test("Email alone cannot grant admin access", async () => {
  const now = new Date(Date.now() - 5000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("transactions").doc("alice_tx").set({
      userId: ALICE_UID,
      reference: "TXN-ALICE1",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 10000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: now,
      updatedAt: now,
    });
  });

  const spoofed = testEnv.authenticatedContext("spoof_uid", {
    email: ADMIN_EMAIL,
    email_verified: true,
  }).firestore();

  await assertFails(spoofed.collection("transactions").get());
  await assertFails(
    spoofed.collection("transactions").doc("alice_tx").update({
      status: "COMPLETED",
      agentNote: "Spoofed",
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("UID-authorized admin can list all transactions, complete request, and notify player", async () => {
  const created = new Date(Date.now() - 5000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("transactions").doc("alice_tx").set({
      userId: ALICE_UID,
      reference: "TXN-ALICE1",
      type: "DEPOSIT",
      status: "PENDING",
      amount: 25000,
      playerId: "TEST_PLAYER_001",
      paymentMethod: "Bank transfer",
      createdAt: created,
      updatedAt: created,
    });
  });

  await testEnv.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection("admins").doc(ADMIN_UID).set({role: "admin"});
  });
  const admin = testEnv.authenticatedContext(ADMIN_UID, {
    email: ADMIN_EMAIL,
    email_verified: true,
  }).firestore();

  await assertSucceeds(admin.collection("transactions").get());
  await assertSucceeds(
    admin.collection("transactions").doc("alice_tx").update({
      status: "COMPLETED",
      agentNote: "MobCash deposit credited to 1xBet",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Admin cannot mutate immutable amount or userId
  await assertFails(
    admin.collection("transactions").doc("alice_tx").update({
      amount: 999999,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Admin creates player notification
  await assertSucceeds(
    admin.collection("users").doc(ALICE_UID).collection("notifications").doc("notif_complete").set({
      title: "Deposit Credited via MobCash",
      message: "TXN-ALICE1 · LKR 25,000 credited to 1xBet",
      type: "COMPLETED",
      transactionRef: "TXN-ALICE1",
      read: false,
      createdAt: new Date(Date.now() - 1000),
    })
  );

  // Alice can list and mark her notification as read
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertSucceeds(
    alice.collection("users").doc(ALICE_UID).collection("notifications").get()
  );
  await assertSucceeds(
    alice.collection("users").doc(ALICE_UID).collection("notifications").doc("notif_complete").update({
      read: true,
    })
  );
  // Alice cannot spoof COMPLETED notification directly
  await assertFails(
    alice.collection("users").doc(ALICE_UID).collection("notifications").doc("notif_spoof").set({
      title: "Fake Complete",
      message: "Fake",
      type: "COMPLETED",
      read: false,
      createdAt: new Date(Date.now() - 1000),
    })
  );
});

test("Player can manage own profile and read shared app_config", async () => {
  const created = new Date(Date.now() - 5000);
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertSucceeds(
    alice.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      name: "Test User",
      playerId: "TEST_PLAYER_001",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    alice.collection("users").doc(ALICE_UID).update({
      name: "Test User Updated",
      playerId: "TEST_PLAYER_001",
      savedPlayerIds: ["TEST_PLAYER_001", "TEST_PLAYER_002"],
      savedBankPresets: [
        {
          id: "preset_1",
          bank: "Sampath Bank",
          accountNumber: "000000000002",
          contactNumber: "0000000000",
        },
      ],
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  // Reject oversized savedPlayerIds list (> 10 entries)
  await assertFails(
    alice.collection("users").doc(ALICE_UID).update({
      savedPlayerIds: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"],
      updatedAt: new Date(Date.now() - 500),
    })
  );

  await testEnv.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection("admins").doc(ADMIN_UID).set({role: "admin"});
  });
  const admin = testEnv.authenticatedContext(ADMIN_UID, {
    email: ADMIN_EMAIL,
    email_verified: true,
  }).firestore();
  await assertSucceeds(
    admin.collection("app_config").doc("settings").set({
      whatsappNumber: "+94000000000",
      minTransaction: 1000,
      maxTransaction: 500000,
      promoCode: "TEST_PROMO",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertSucceeds(alice.collection("app_config").doc("settings").get());
  await assertFails(
    alice.collection("app_config").doc("settings").set({
      whatsappNumber: "+94000000001",
      minTransaction: 1000,
      maxTransaction: 500000,
      promoCode: "HACK",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Disabled key and historical plaintext cannot authorize withdrawal writes", async () => {
  const timestamp = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  const base = {userId:ALICE_UID,reference:"TXN-OLD",type:"WITHDRAWAL",status:"PENDING",amount:2000,
    playerId:"TEST_PLAYER",paymentMethod:"Bank payout",accountName:"Test Holder",bank:"Synthetic bank",
    accountNumber:"000000000001",createdAt:timestamp(),updatedAt:timestamp()};
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc("withdrawal_keys/active").set({enabled:false,keyId:"TEST_KEY"});
    await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
    await db.doc("transactions/old_plaintext").set({...base,securityCode:"SYNTHETIC"});
  });
  await assertFails(alice.doc("transactions/plaintext").set({...base,securityCode:"SYNTHETIC"}));
  const tx = alice.doc("transactions/disabled_key");
  const batch = alice.batch();
  batch.set(tx,{...base,encryptedWithdrawal:true});
  batch.set(tx.collection("private").doc("withdrawal"),{version:1,keyId:"TEST_KEY",
    wrappedKey:"A".repeat(342),nonce:"B".repeat(16),ciphertext:"C".repeat(40),createdAt:timestamp()});
  await assertFails(batch.commit());
  await assertSucceeds(alice.doc("transactions/old_plaintext").get());
  await assertFails(admin.doc("transactions/old_plaintext").update({status:"PROCESSING",updatedAt:timestamp()}));
});

test("Admin membership cannot be self-granted; only authorized users can export all transactions", async () => {
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.collection("admins").doc(ADMIN_UID).set({role:"admin"});
    await db.collection("transactions").doc("review_tx").set({userId: ALICE_UID});
  });
  const bob = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bob.collection("admins").doc(BOB_UID).set({role:"admin"}));
  await assertFails(bob.collection("transactions").get());
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  await assertSucceeds(admin.collection("transactions").get());
});

test("Withdrawal accountName validation and ownership", async () => {
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const timestamp = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  await testEnv.withSecurityRulesDisabled(ctx => ctx.firestore().doc("withdrawal_keys/active")
    .set({enabled:true,keyId:"TEST_KEY"}));
  const base = {
    userId: ALICE_UID, reference: "TXN-TEST", type: "WITHDRAWAL", encryptedWithdrawal:true,
    status: "PENDING", amount: 1000, playerId: "TEST_PLAYER_001",
    paymentMethod: "Bank payout", bank: "Test Bank", accountNumber: "000000000002",
    createdAt: timestamp(), updatedAt: timestamp(),
  };
  const submit = (name, fields) => {
    const tx = alice.doc("transactions/"+name);
    const batch = alice.batch();
    batch.set(tx, {...base,...fields});
    batch.set(tx.collection("private").doc("withdrawal"),{version:1,keyId:"TEST_KEY",
      wrappedKey:"A".repeat(342),nonce:"B".repeat(16),ciphertext:"C".repeat(40),createdAt:timestamp()});
    return batch.commit();
  };
  for (const [i, accountName] of [null, 123, "", " ", "   ", "A", "A".repeat(121)].entries())
    await assertFails(submit("invalid_name_"+i,{accountName}));
  await assertFails(submit("missing_name",{}));
  await assertFails(submit("wrong_owner",{userId:BOB_UID, accountName:"Test User"}));
  await assertSucceeds(submit("valid_name",{accountName:"Test User"}));
  await assertSucceeds(submit("max_name",{accountName:"A".repeat(120)}));
});

test("Admin membership removal revokes access; claims alone do not grant access", async () => {
  const admin = testEnv.authenticatedContext(ADMIN_UID, {admin: true}).firestore();
  await assertFails(admin.collection("transactions").get());
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection("admins").doc(ADMIN_UID).set({role: "admin"});
  });
  await assertSucceeds(admin.collection("transactions").get());
  await assertFails(admin.collection("admins").doc(BOB_UID).set({role: "admin"}));
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().collection("admins").doc(ADMIN_UID).delete();
  });
  await assertFails(admin.collection("transactions").get());
});

test("Encrypted withdrawal requires atomic private envelope and rejects legacy downgrade", async () => {
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bob = testEnv.authenticatedContext(BOB_UID).firestore();
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  require("firebase/compat/firestore");
  const timestamp = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  await testEnv.withSecurityRulesDisabled(async ctx => {
    await ctx.firestore().doc("withdrawal_keys/active").set({enabled:true,keyId:"TEST_KEY",publicKeySpki:"SYNTHETIC"});
    await ctx.firestore().doc("admins/"+ADMIN_UID).set({role:"admin"});
  });
  const data = {userId:ALICE_UID,reference:"TXN-TEST",type:"WITHDRAWAL",status:"PENDING",amount:2000,
    playerId:"TEST_PLAYER",paymentMethod:"Bank payout",accountName:"Test Holder",bank:"Synthetic bank",accountNumber:"000000000001",
    createdAt:timestamp(),updatedAt:timestamp()};
  const secret = {version:1,keyId:"TEST_KEY",wrappedKey:"A".repeat(342),nonce:"B".repeat(16),
    ciphertext:"C".repeat(40),createdAt:timestamp()};
  const tx = alice.doc("transactions/enc_tx");
  await assertFails(tx.set({...data,securityCode:"SYNTHETIC"}));
  await assertFails(tx.set({...data,encryptedWithdrawal:true}));
  await assertFails(tx.collection("private").doc("withdrawal").set(secret));
  const bad = alice.batch();
  bad.set(tx,{...data,encryptedWithdrawal:true,securityCode:"SYNTHETIC"});
  bad.set(tx.collection("private").doc("withdrawal"),secret);
  await assertFails(bad.commit());
  const stale = alice.batch();
  stale.set(tx,{...data,encryptedWithdrawal:true});
  stale.set(tx.collection("private").doc("withdrawal"),{...secret,keyId:"OLD_KEY"});
  await assertFails(stale.commit());
  const good = alice.batch();
  good.set(tx,{...data,encryptedWithdrawal:true});
  good.set(tx.collection("private").doc("withdrawal"),secret);
  await assertSucceeds(good.commit());
  await assertSucceeds(tx.get());
  await assertFails(bob.doc(tx.path).get());
  for (const db of [alice,bob,admin]) {
    await assertFails(db.doc(tx.path+"/private/withdrawal").get());
    await assertFails(db.doc("withdrawal_keys/active").update({enabled:false}));
  }
  await assertSucceeds(admin.doc(tx.path).update({status:"PROCESSING",updatedAt:timestamp()}));
  await assertFails(admin.doc(tx.path).update({status:"COMPLETED",updatedAt:timestamp()}));
  await assertSucceeds(admin.doc(tx.path).update({status:"REJECTED",updatedAt:timestamp()}));
});

test("Private receipt policy enforces owner grant and immutable metadata", async () => {
  require("firebase/compat/firestore");
  const ts = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bob = testEnv.authenticatedContext(BOB_UID).firestore();
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc("receipt_policy/active").set({enabled:true});
    await db.doc("receipt_uploaders/"+ALICE_UID).set({enabled:true});
    await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
  });
  const data = {userId:ALICE_UID,reference:"TXN-RECEIPT",type:"DEPOSIT",status:"PENDING",amount:2000,
    playerId:"TEST_PLAYER",paymentMethod:"Bank transfer",createdAt:ts(),updatedAt:ts()};
  const metadata = {receiptStoragePath:"receipts/"+ALICE_UID+"/receipt_tx/slip.jpg",
    receiptSha256:"a".repeat(64),receiptSizeBytes:128,receiptMimeType:"image/jpeg",receiptUploadedAt:ts()};
  const tx = alice.doc("transactions/receipt_tx");
  await assertSucceeds(alice.doc("receipt_uploaders/"+ALICE_UID).get());
  await assertFails(bob.doc("receipt_uploaders/"+ALICE_UID).get());
  await assertFails(bob.doc("receipt_uploaders/"+BOB_UID).set({enabled:true}));
  await assertFails(tx.set({...data,slipImageBase64:"SYNTHETIC"}));
  await assertFails(tx.set({...data,...metadata,receiptSizeBytes:255001}));
  await assertFails(tx.set({...data,...metadata,receiptStoragePath:"receipts/OTHER_USER/receipt_tx/slip.jpg"}));
  await assertFails(tx.set({...data,...metadata,slipImageBase64:"SYNTHETIC"}));
  await assertFails(tx.set({...data,...metadata}));
  const attestation = "receipt_attestations/"+ALICE_UID+"/receipts/receipt_tx";
  const proof = {userId:ALICE_UID,storagePath:metadata.receiptStoragePath,
    sha256:metadata.receiptSha256,sizeBytes:metadata.receiptSizeBytes,mimeType:"image/jpeg"};
  await assertFails(alice.doc(attestation).set(proof));
  await testEnv.withSecurityRulesDisabled(async ctx => ctx.firestore().doc(attestation).set(proof));
  await assertFails(tx.set({...data,...metadata,receiptSha256:"b".repeat(64)}));
  await assertSucceeds(tx.set({...data,...metadata}));
  await assertFails(bob.doc(tx.path).get());
  await assertSucceeds(admin.doc(tx.path).get());
  await assertFails(admin.doc(tx.path).update({receiptSha256:"b".repeat(64),updatedAt:ts()}));
  await assertSucceeds(admin.doc(tx.path).update({status:"PROCESSING",updatedAt:ts()}));
  await assertFails(admin.doc(tx.path).update({status:"COMPLETED",updatedAt:ts()}));
  await assertSucceeds(admin.doc(tx.path).update({status:"REJECTED",updatedAt:ts()}));
});

test("Admin status and notification batch is atomic; terminal decisions cannot reopen", async () => {
  require("firebase/compat/firestore");
  const ts = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  const created = new Date(Date.now() - 1000);
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
    await db.doc("transactions/atomic_tx").set({userId:ALICE_UID,reference:"TXN-ATOMIC",
      type:"DEPOSIT",status:"PENDING",amount:2000,playerId:"TEST_PLAYER",
      paymentMethod:"Bank transfer",createdAt:created,updatedAt:created});
  });
  const tx = admin.doc("transactions/atomic_tx");
  const notice = admin.doc("users/"+ALICE_UID+"/notifications/atomic_notice");
  const data = {title:"Request completed",message:"Synthetic completion",type:"COMPLETED",
    transactionRef:"TXN-ATOMIC",read:false,createdAt:ts()};
  const denied = admin.batch();
  denied.update(tx,{status:"COMPLETED",updatedAt:ts()});
  denied.set(notice,{...data,message:"X".repeat(401)});
  await assertFails(denied.commit());
  require("node:assert/strict").equal((await tx.get()).data().status,"PENDING");
  require("node:assert/strict").equal((await notice.get()).exists,false);
  const good = admin.batch();
  good.update(tx,{status:"COMPLETED",updatedAt:ts()});
  good.set(notice,data);
  await assertSucceeds(good.commit());
  require("node:assert/strict").equal((await tx.get()).data().status,"COMPLETED");
  require("node:assert/strict").equal((await notice.get()).exists,true);
  for (const status of ["PENDING","PROCESSING","REJECTED"]) {
    await assertFails(tx.update({status,updatedAt:ts()}));
  }
  await assertSucceeds(tx.update({agentNote:"Synthetic note",updatedAt:ts()}));
});

test("Owner cursor history is stable for equal timestamps and cannot read another owner's rows", async () => {
  const ts = new Date(Date.now() - 1000);
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [doc,owner] of [["page_a",ALICE_UID],["page_b",ALICE_UID],["page_c",ALICE_UID],["page_other",BOB_UID]]) {
      await db.doc("transactions/"+doc).set({userId:owner,reference:"TXN-"+doc,
        type:"DEPOSIT",status:"PENDING",amount:2000,playerId:"TEST_PLAYER",
        paymentMethod:"Bank transfer",createdAt:ts,updatedAt:ts});
    }
  });
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const field = require("firebase/compat/app").default.firestore.FieldPath.documentId();
  const query = alice.collection("transactions").where("userId","==",ALICE_UID)
    .orderBy("createdAt","desc").orderBy(field,"desc");
  const page1 = await assertSucceeds(query.limit(2).get());
  const assert = require("node:assert/strict");
  assert.deepEqual(page1.docs.map(d=>d.id),["page_c","page_b"]);
  const last = page1.docs[1];
  const page2 = await assertSucceeds(query.startAfter(last.get("createdAt"),last.id).limit(2).get());
  assert.deepEqual(page2.docs.map(d=>d.id),["page_a"]);
  await assertFails(alice.collection("transactions").where("userId","==",BOB_UID)
    .orderBy("createdAt","desc").orderBy(field,"desc").limit(2).get());
});

test("Admin active queues page oldest requests independently of recent history and deny revoked admins", async () => {
  const old = new Date(Date.now() - 100000), recent = new Date(Date.now() - 1000);
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
    for (const [id,status,createdAt] of [
      ["old_a","PENDING",old],["old_b","PENDING",old],["old_c","PENDING",old],
      ["recent_pending","PENDING",recent],["processing","PROCESSING",old],
      ["done","COMPLETED",recent]
    ]) {
      await db.doc("transactions/"+id).set({userId:ALICE_UID,reference:"TXN-"+id,
        type:"DEPOSIT",status,amount:2000,playerId:"TEST_PLAYER",
        paymentMethod:"Bank transfer",createdAt,updatedAt:createdAt});
    }
  });
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  const alice = testEnv.authenticatedContext(ALICE_UID).firestore();
  const field = require("firebase/compat/app").default.firestore.FieldPath.documentId();
  const queue = (db, status) => db.collection("transactions").where("status","==",status)
    .orderBy("createdAt","asc").orderBy(field,"asc");
  const assert = require("node:assert/strict");
  const page1 = await assertSucceeds(queue(admin,"PENDING").limit(2).get());
  assert.deepEqual(page1.docs.map(d=>d.id),["old_a","old_b"]);
  const cursor = page1.docs[1];
  const page2 = await assertSucceeds(queue(admin,"PENDING").startAfter(cursor.get("createdAt"),cursor.id).limit(2).get());
  assert.deepEqual(page2.docs.map(d=>d.id),["old_c","recent_pending"]);
  assert.deepEqual((await assertSucceeds(queue(admin,"PROCESSING").limit(2).get())).docs.map(d=>d.id),["processing"]);
  await assertFails(queue(alice,"PENDING").limit(2).get());
  await testEnv.withSecurityRulesDisabled(async ctx=>ctx.firestore().doc("admins/"+ADMIN_UID).delete());
  await assertFails(queue(admin,"PENDING").startAfter(cursor.get("createdAt"),cursor.id).limit(2).get());
});

// Exercise the policy-enforced branch against the disposable demo emulator.
test("Operational policy rejects unauthenticated receipt metadata, plaintext and client completion", async () => {
  const strictRules=fs.readFileSync("./firestore.rules","utf8").replace("return database != '(default)';","return true;");
  const strict=await initializeTestEnvironment({projectId:PROJECT_ID+"-strict",firestore:{rules:strictRules,host:emulatorHost,port:emulatorPort}});
  try {
    await strict.clearFirestore();
    require("firebase/compat/firestore");
    const ts=require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
    const alice=strict.authenticatedContext(ALICE_UID).firestore();
    const admin=strict.authenticatedContext(ADMIN_UID).firestore();
    const id="11111111-1111-4111-8111-111111111111";
    const base={userId:ALICE_UID,reference:"TXN-"+id,type:"DEPOSIT",status:"PENDING",amount:2000,
      playerId:"SYNTHETIC_PLAYER",paymentMethod:"Bank transfer",createdAt:ts(),updatedAt:ts()};
    const tx=alice.doc("transactions/"+id);
    await strict.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
      await db.doc("receipt_policy/active").set({enabled:true});
      await db.doc("withdrawal_keys/active").set({enabled:true,keyId:"TEST_KEY_1",publicKeySpki:"SYNTHETIC"});
      await db.doc("receipt_uploaders/"+ALICE_UID).set({enabled:true});
    });
    await assertFails(tx.set({...base,slipImageBase64:"SYNTHETIC"}));
    await assertFails(tx.set({...base,type:"WITHDRAWAL",accountName:"Synthetic holder",bank:"Synthetic",
      accountNumber:"0000000001",securityCode:"TEST_ONLY"}));
    const meta={receiptStoragePath:"receipts/"+ALICE_UID+"/"+id+"/slip.jpg",receiptSha256:"a".repeat(64),
      receiptSizeBytes:128,receiptMimeType:"image/jpeg",receiptUploadedAt:ts()};
    await assertFails(tx.set({...base,...meta}));
    await strict.withSecurityRulesDisabled(async ctx=>ctx.firestore().doc("receipt_attestations/"+ALICE_UID+"/receipts/"+id)
      .set({userId:ALICE_UID,storagePath:meta.receiptStoragePath,sha256:meta.receiptSha256,sizeBytes:128,mimeType:"image/jpeg"}));
    await assertFails(tx.set({...base,...meta,reference:"WRONG"}));
    await assertSucceeds(tx.set({...base,...meta}));
    await assertFails(admin.doc(tx.path).update({status:"COMPLETED",updatedAt:ts()}));
  } finally { await strict.cleanup(); }
});

test("Current configured limits constrain new requests only; invalid admin limits are denied", async () => {
  const alice=testEnv.authenticatedContext(ALICE_UID).firestore();
  const admin=testEnv.authenticatedContext(ADMIN_UID).firestore();
  const now=new Date(Date.now()-1000);
  await testEnv.withSecurityRulesDisabled(async ctx=>ctx.firestore().doc("admins/"+ADMIN_UID).set({role:"admin"}));
  const settings=admin.doc("app_config/settings");
  const policy={whatsappNumber:"+94000000000",minTransaction:2000,maxTransaction:3000,promoCode:"TEST",updatedAt:now};
  await assertFails(settings.set({...policy,minTransaction:999}));
  await assertFails(settings.set({...policy,maxTransaction:500001}));
  await assertFails(settings.set({...policy,minTransaction:3001}));
  await assertSucceeds(settings.set(policy));
  const base={userId:ALICE_UID,reference:"TEST_LIMIT",type:"DEPOSIT",status:"PENDING",playerId:"TEST_PLAYER",
    paymentMethod:"Synthetic",createdAt:now,updatedAt:now};
  await assertFails(alice.doc("transactions/too_small").set({...base,amount:1999}));
  await assertFails(alice.doc("transactions/too_large").set({...base,amount:3001}));
  await assertSucceeds(alice.doc("transactions/minimum").set({...base,amount:2000}));
  await assertSucceeds(alice.doc("transactions/maximum").set({...base,amount:3000}));
  await assertSucceeds(settings.update({minTransaction:2500}));
  await assertSucceeds(admin.doc("transactions/minimum").update({status:"PROCESSING",updatedAt:now}));
  await testEnv.withSecurityRulesDisabled(async ctx=>ctx.firestore().doc(settings.path).update({maxTransaction:10000000}));
  await assertFails(alice.doc("transactions/bad_policy").set({...base,amount:2500}));
});

test("Concurrent profile transactions preserve both player IDs and bank presets", async () => {
  const assert=require("node:assert/strict");
  const a=testEnv.authenticatedContext(ALICE_UID).firestore();
  const b=testEnv.authenticatedContext(ALICE_UID).firestore();
  const path="users/"+ALICE_UID;
  const now=new Date(Date.now()-1000);
  await assertSucceeds(a.doc(path).set({userId:ALICE_UID,name:"Synthetic",playerId:"PLAYER_A",
    savedPlayerIds:["PLAYER_A"],savedBankPresets:[],createdAt:now,updatedAt:now}));
  const player=(db,id)=>db.runTransaction(async tx=>{
    const doc=db.doc(path), snap=await tx.get(doc);
    const ids=[id,...snap.data().savedPlayerIds.filter(x=>x!==id)].slice(0,10);
    tx.update(doc,{savedPlayerIds:ids,updatedAt:now});
  });
  const bank=(db,id)=>db.runTransaction(async tx=>{
    const doc=db.doc(path), snap=await tx.get(doc);
    const item={id,bank:"Synthetic",accountNumber:id==="BANK_A"?"00000001":"00000002"};
    tx.update(doc,{savedBankPresets:[item,...snap.data().savedBankPresets].slice(0,10),updatedAt:now});
  });
  await Promise.all([player(a,"PLAYER_B"),bank(b,"BANK_A"),player(b,"PLAYER_C"),bank(a,"BANK_B")]);
  const saved=(await a.doc(path).get()).data();
  assert.deepEqual(saved.savedPlayerIds.sort(),["PLAYER_A","PLAYER_B","PLAYER_C"]);
  assert.deepEqual(saved.savedBankPresets.map(x=>x.id).sort(),["BANK_A","BANK_B"]);
});

test("Active withdrawal key is read-only for all clients; private registries are inaccessible", async () => {
  const value = {enabled:true,keyId:"SYNTHETIC_KEY",publicKeySpki:"SYNTHETIC"};
  await testEnv.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    await db.doc("admins/"+ADMIN_UID).set({role:"admin"});
    await db.doc("withdrawal_keys/active").set(value);
    await db.doc("withdrawal_keys/inactive").set(value);
    await db.doc("withdrawal_key_versions/SYNTHETIC_KEY").set({state:"ACTIVE"});
    await db.doc("withdrawal_reviewers/"+ADMIN_UID).set({enabled:true});
  });
  const anon=testEnv.unauthenticatedContext().firestore();
  await assertFails(anon.doc("withdrawal_keys/active").get());
  for (const uid of [ALICE_UID,BOB_UID,ADMIN_UID]) {
    const db=testEnv.authenticatedContext(uid).firestore();
    await assertSucceeds(db.doc("withdrawal_keys/active").get());
    await assertFails(db.collection("withdrawal_keys").get());
    await assertFails(db.doc("withdrawal_keys/inactive").get());
    for (const path of ["withdrawal_keys/active","withdrawal_key_versions/SYNTHETIC_KEY","withdrawal_reviewers/"+ADMIN_UID]) {
      await assertFails(db.doc(path).set(value));
      await assertFails(db.doc(path).update({enabled:false}));
      await assertFails(db.doc(path).delete());
      if (path !== "withdrawal_keys/active") await assertFails(db.doc(path).get());
    }
    await assertFails(db.doc("withdrawal_keys/new").set(value));
    await assertFails(db.doc("withdrawal_key_versions/new").set(value));
    await assertFails(db.doc("withdrawal_reviewers/"+uid).set({enabled:true}));
  }
});

test("Verified owner email can bootstrap own admin doc; unverified or wrong users cannot", async () => {
  require("firebase/compat/firestore");
  const ts = require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp;
  const owner = testEnv.authenticatedContext("owner_uid_1", {
    email: "lakmalsujith25@gmail.com",
    email_verified: true,
  }).firestore();
  const unverifiedOwner = testEnv.authenticatedContext("owner_uid_2", {
    email: "lakmalsujith25@gmail.com",
    email_verified: false,
  }).firestore();
  const other = testEnv.authenticatedContext(BOB_UID, {
    email: "bob@example.com",
    email_verified: true,
  }).firestore();

  await assertFails(other.doc("admins/" + BOB_UID).set({role: "admin", email: "bob@example.com", createdAt: ts()}));
  await assertFails(unverifiedOwner.doc("admins/owner_uid_2").set({role: "admin", email: "lakmalsujith25@gmail.com", createdAt: ts()}));
  await assertFails(owner.doc("admins/" + BOB_UID).set({role: "admin", email: "lakmalsujith25@gmail.com", createdAt: ts()}));
  await assertSucceeds(owner.doc("admins/owner_uid_1").set({role: "admin", email: "lakmalsujith25@gmail.com", createdAt: ts()}));
  await assertFails(owner.doc("admins/owner_uid_1").update({role: "superadmin"}));
  await assertFails(owner.doc("admins/owner_uid_1").delete());
});
