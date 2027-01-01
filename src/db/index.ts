/// <reference types="@cloudflare/workers-types" />
// Data-access layer.
//
// IMPORTANT: soft-delete filtering is enforced HERE, structurally.
// Never leave `deleted_at IS NULL` to individual callers - forgetting once
// produces wrong money. See docs/adr/0004 and SPEC §11 hazard 1.
//
// The drizzle instance is deliberately NOT exported. Reads are only reachable
// through the named helpers below, each of which already excludes deleted rows
// (and left members, where "current member" is what is meant).
//
// Writes return the drizzle statement instead of running it. A statement is
// awaitable, so `await db.insertExpense(...)` executes it; it is also a valid
// batch item, so `db.batch([...])` runs several atomically. D1 has no
// cross-request transaction - batch is what keeps the 1:1 ledger auto-create
// and bulk settle from half-applying (SPEC §11 hazard 2).
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, or, sql as raw } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/d1";
import * as t from "~/db/schema";
import { uuidv7 } from "~/shared/id";

type Insert<T extends { $inferInsert: unknown }> = T["$inferInsert"];

export function createDb(d1: D1Database) {
  const db = drizzle(d1);

  const liveMember = (ledgerId: string) =>
    and(eq(t.ledgerMembers.ledgerId, ledgerId), isNull(t.ledgerMembers.leftAt), isNull(t.ledgerMembers.deletedAt));

  /**
   * "This invite could be redeemed right now." Assumes the query has LEFT JOINed
   * `ledgers` on `invites.ledger_id`.
   *
   * The `invites_enabled` clause is why disabling invites on a ledger kills the
   * links already out there rather than only stopping new ones: an open invite is
   * a bearer credential, and leaving one live on a ledger that just opted out is
   * the failure the toggle exists to prevent. The rows are kept, not revoked, so
   * turning the toggle back on restores them for whatever TTL they have left.
   * An instance invite (ledgerId null) has no ledger and is unaffected.
   */
  const redeemable = (now: number) =>
    and(
      isNull(t.invites.consumedAt),
      isNull(t.invites.revokedAt),
      gt(t.invites.expiresAt, now),
      or(isNull(t.invites.ledgerId), and(isNull(t.ledgers.deletedAt), eq(t.ledgers.invitesEnabled, true))),
    );

  return {
    /** Run several statements atomically. D1 has no cross-request transaction. */
    batch: <U extends BatchItem<"sqlite">, T extends Readonly<[U, ...U[]]>>(stmts: T) => db.batch(stmts),

    // ---- users -----------------------------------------------------------
    async findUserById(id: string) {
      const [row] = await db
        .select()
        .from(t.users)
        .where(and(eq(t.users.id, id), isNull(t.users.deletedAt)))
        .limit(1);
      return row;
    },
    async listUsers() {
      return db.select().from(t.users).where(isNull(t.users.deletedAt));
    },
    async findOwner() {
      const [row] = await db
        .select()
        .from(t.users)
        .where(and(eq(t.users.isOwner, true), isNull(t.users.deletedAt)))
        .limit(1);
      return row;
    },
    /** Email is stored lowercased; callers must lowercase before looking up. */
    async findUserByEmail(email: string) {
      const [row] = await db
        .select()
        .from(t.users)
        .where(and(eq(t.users.email, email), isNull(t.users.deletedAt)))
        .limit(1);
      return row;
    },
    insertUser: (v: Insert<typeof t.users>) => db.insert(t.users).values(v),
    updateUser: (id: string, v: Partial<Insert<typeof t.users>>) =>
      db
        .update(t.users)
        .set(v)
        .where(and(eq(t.users.id, id), isNull(t.users.deletedAt))),
    /** Soft-delete. The email is released so the address can be re-invited; the
     *  display name stays, because every expense they touched still names them. */
    softDeleteUser: (id: string, at: number) =>
      db
        .update(t.users)
        .set({ deletedAt: at, email: null, passwordHash: null })
        .where(and(eq(t.users.id, id), isNull(t.users.deletedAt))),
    /** Every membership they hold becomes "left". Their splits are untouched -
     *  balances are derived from splits, not from membership. */
    markUserLeftEverywhere: (userId: string, at: number) =>
      db
        .update(t.ledgerMembers)
        .set({ leftAt: at })
        .where(and(eq(t.ledgerMembers.userId, userId), isNull(t.ledgerMembers.leftAt))),

    // ---- credentials -----------------------------------------------------
    async findCredential(credentialId: string) {
      const [row] = await db
        .select()
        .from(t.credentials)
        .where(and(eq(t.credentials.credentialId, credentialId), isNull(t.credentials.revokedAt)))
        .limit(1);
      return row;
    },
    async listCredentials(userId: string) {
      return db
        .select()
        .from(t.credentials)
        .where(and(eq(t.credentials.userId, userId), isNull(t.credentials.revokedAt)));
    },
    insertCredential: (v: Insert<typeof t.credentials>) => db.insert(t.credentials).values(v),
    touchCredential: (id: string, counter: number, at: number) =>
      db.update(t.credentials).set({ counter, lastUsedAt: at }).where(eq(t.credentials.id, id)),
    revokeCredential: (id: string, at: number) =>
      db.update(t.credentials).set({ revokedAt: at }).where(eq(t.credentials.id, id)),

    // ---- sessions --------------------------------------------------------
    /** Unexpired session + its live user, or undefined. */
    async findSessionByTokenHash(tokenHash: string, now: number) {
      const [row] = await db
        .select({ session: t.sessions, user: t.users })
        .from(t.sessions)
        .innerJoin(t.users, eq(t.users.id, t.sessions.userId))
        .where(and(eq(t.sessions.tokenHash, tokenHash), gt(t.sessions.expiresAt, now), isNull(t.users.deletedAt)))
        .limit(1);
      return row;
    },
    insertSession: (v: Insert<typeof t.sessions>) => db.insert(t.sessions).values(v),
    /** Sliding window: expiresAt moves with lastSeenAt, or the session never actually slides. */
    touchSession: (id: string, at: number, expiresAt: number) =>
      db.update(t.sessions).set({ lastSeenAt: at, expiresAt }).where(eq(t.sessions.id, id)),
    deleteSessionByTokenHash: (tokenHash: string) => db.delete(t.sessions).where(eq(t.sessions.tokenHash, tokenHash)),
    /** Signs a user out everywhere. Used when the owner deletes an account -
     *  a soft-deleted user still holds live session rows otherwise. */
    deleteSessionsForUser: (userId: string) => db.delete(t.sessions).where(eq(t.sessions.userId, userId)),

    // ---- ledgers ---------------------------------------------------------
    /** Every live ledger the user is a current member of. Pinned ones (the
     *  viewer's own preference, issue #26) sort first; ties fall back to the
     *  existing newest-first order. */
    async listLedgersForUser(userId: string) {
      return db
        .select({ ledger: t.ledgers, memberId: t.ledgerMembers.id, pinned: t.ledgerMembers.pinned })
        .from(t.ledgers)
        .innerJoin(t.ledgerMembers, eq(t.ledgerMembers.ledgerId, t.ledgers.id))
        .where(
          and(
            eq(t.ledgerMembers.userId, userId),
            isNull(t.ledgerMembers.leftAt),
            isNull(t.ledgerMembers.deletedAt),
            isNull(t.ledgers.deletedAt),
          ),
        )
        .orderBy(desc(t.ledgerMembers.pinned), desc(t.ledgers.createdAt));
    },
    async findLedger(ledgerId: string) {
      const [row] = await db
        .select()
        .from(t.ledgers)
        .where(and(eq(t.ledgers.id, ledgerId), isNull(t.ledgers.deletedAt)))
        .limit(1);
      return row;
    },
    insertLedger: (v: Insert<typeof t.ledgers>) => db.insert(t.ledgers).values(v),
    updateLedger: (ledgerId: string, v: Partial<Insert<typeof t.ledgers>>) =>
      db
        .update(t.ledgers)
        .set(v)
        .where(and(eq(t.ledgers.id, ledgerId), isNull(t.ledgers.deletedAt))),
    softDeleteLedger: (ledgerId: string, at: number) =>
      db
        .update(t.ledgers)
        .set({ deletedAt: at })
        .where(and(eq(t.ledgers.id, ledgerId), isNull(t.ledgers.deletedAt))),

    // ---- members ---------------------------------------------------------
    /** Current members only: not left, not deleted. */
    async listMembers(ledgerId: string) {
      return db.select().from(t.ledgerMembers).where(liveMember(ledgerId)).orderBy(t.ledgerMembers.joinedAt);
    },
    async findMember(ledgerId: string, userId: string) {
      const [row] = await db
        .select()
        .from(t.ledgerMembers)
        .where(and(liveMember(ledgerId), eq(t.ledgerMembers.userId, userId)))
        .limit(1);
      return row;
    },
    /**
     * Upsert on (ledgerId, userId): a member who left and is re-invited becomes current
     * again rather than colliding with the unique index. Guest rows have a null userId
     * and so never hit the conflict target.
     */
    insertMember: (v: Insert<typeof t.ledgerMembers>) =>
      db
        .insert(t.ledgerMembers)
        .values(v)
        .onConflictDoUpdate({
          target: [t.ledgerMembers.ledgerId, t.ledgerMembers.userId],
          set: { leftAt: null, deletedAt: null, joinedAt: v.joinedAt },
        }),
    updateMember: (memberId: string, v: Partial<Insert<typeof t.ledgerMembers>>) =>
      db
        .update(t.ledgerMembers)
        .set(v)
        .where(and(eq(t.ledgerMembers.id, memberId), isNull(t.ledgerMembers.deletedAt))),

    // ---- invites ---------------------------------------------------------
    /** Unconsumed, unrevoked, unexpired. A ledger invite additionally needs its
     *  ledger to be live; an instance invite (ledgerId null) has no ledger to
     *  check, which is why this is a LEFT join and not an inner one. */
    async findUsableInvite(tokenHash: string, now: number) {
      const [row] = await db
        .select({ invite: t.invites, ledger: t.ledgers })
        .from(t.invites)
        .leftJoin(t.ledgers, eq(t.ledgers.id, t.invites.ledgerId))
        .where(and(eq(t.invites.tokenHash, tokenHash), redeemable(now)))
        .limit(1);
      return row;
    },
    /** Every live ledger on the instance. Owner-only - the admin panel is the
     *  single caller, and membership is deliberately not consulted. */
    async listAllLedgers() {
      return db.select().from(t.ledgers).where(isNull(t.ledgers.deletedAt)).orderBy(desc(t.ledgers.createdAt));
    },
    /** Invites that could still be redeemed right now. A leaked invite is
     *  potentially account access (CONTEXT.md), so the owner can see and revoke
     *  every one that is still live. */
    async listOpenInvites(now: number) {
      return db
        .select({ invite: t.invites, ledger: t.ledgers })
        .from(t.invites)
        .leftJoin(t.ledgers, eq(t.ledgers.id, t.invites.ledgerId))
        .where(redeemable(now))
        .orderBy(desc(t.invites.createdAt));
    },
    insertInvite: (v: Insert<typeof t.invites>) => db.insert(t.invites).values(v),
    /** Single-use: the WHERE clause is the guard against a double-accept race. */
    consumeInvite: (id: string, userId: string, at: number) =>
      db
        .update(t.invites)
        .set({ consumedAt: at, consumedBy: userId })
        .where(and(eq(t.invites.id, id), isNull(t.invites.consumedAt))),
    revokeInvite: (id: string, at: number) =>
      db
        .update(t.invites)
        .set({ revokedAt: at })
        .where(and(eq(t.invites.id, id), isNull(t.invites.revokedAt))),

    // ---- recovery tokens -------------------------------------------------
    insertRecoveryToken: (v: Insert<typeof t.recoveryTokens>) => db.insert(t.recoveryTokens).values(v),
    /** Unconsumed, unrevoked, unexpired, and pointing at a live user. Undefined
     *  otherwise - every rejection reason collapses to one, as with invites. */
    async findUsableRecoveryToken(tokenHash: string, now: number) {
      const [row] = await db
        .select({ token: t.recoveryTokens, user: t.users })
        .from(t.recoveryTokens)
        .innerJoin(t.users, eq(t.users.id, t.recoveryTokens.userId))
        .where(
          and(
            eq(t.recoveryTokens.tokenHash, tokenHash),
            isNull(t.recoveryTokens.consumedAt),
            isNull(t.recoveryTokens.revokedAt),
            gt(t.recoveryTokens.expiresAt, now),
            isNull(t.users.deletedAt),
          ),
        )
        .limit(1);
      return row;
    },
    /** Single-use: the WHERE clause is the guard against a double-claim race. */
    consumeRecoveryToken: (id: string, at: number) =>
      db
        .update(t.recoveryTokens)
        .set({ consumedAt: at })
        .where(and(eq(t.recoveryTokens.id, id), isNull(t.recoveryTokens.consumedAt))),

    // ---- expenses --------------------------------------------------------
    /** Live expenses of a ledger, each with its splits. */
    async listExpenses(ledgerId: string) {
      const rows = await db
        .select()
        .from(t.expenses)
        .where(and(eq(t.expenses.ledgerId, ledgerId), isNull(t.expenses.deletedAt)))
        .orderBy(desc(t.expenses.paidAt), desc(t.expenses.createdAt));
      return withSplits(rows);
    },
    async findExpense(ledgerId: string, expenseId: string) {
      const rows = await db
        .select()
        .from(t.expenses)
        .where(and(eq(t.expenses.id, expenseId), eq(t.expenses.ledgerId, ledgerId), isNull(t.expenses.deletedAt)))
        .limit(1);
      const [row] = await withSplits(rows);
      return row;
    },
    /**
     * Search and filter within one ledger. Every clause is optional; with none
     * set this is exactly `listExpenses`. `q` matches description and notes,
     * case-insensitively - SQLite LIKE is already case-insensitive for ASCII.
     */
    async searchExpenses(
      ledgerId: string,
      f: { q?: string; categoryId?: string; memberId?: string; from?: number; to?: number },
    ) {
      const clauses = [eq(t.expenses.ledgerId, ledgerId), isNull(t.expenses.deletedAt)];
      if (f.q) {
        // Escape LIKE wildcards so a user typing "50%" searches for "50%"
        // rather than matching every row. drizzle's `like()` has no ESCAPE
        // option, so the clause is spelled out.
        const pattern = `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
        clauses.push(
          or(
            // `\'` inside a JS template literal is an escaped quote - it eats the
            // backslash and emits `ESCAPE ''`, an empty (invalid) escape char.
            // `\\'` is what actually puts a literal backslash in the SQL text.
            raw`${t.expenses.description} LIKE ${pattern} ESCAPE '\\'`,
            raw`${t.expenses.notes} LIKE ${pattern} ESCAPE '\\'`,
          )!,
        );
      }
      if (f.categoryId) clauses.push(eq(t.expenses.categoryId, f.categoryId));
      if (f.from !== undefined) clauses.push(gte(t.expenses.paidAt, f.from));
      if (f.to !== undefined) clauses.push(lte(t.expenses.paidAt, f.to));
      // "involving this member" means payer OR participant, so it needs the
      // splits table - a bare payer filter would silently hide their shares.
      if (f.memberId) {
        clauses.push(
          or(
            eq(t.expenses.payerMemberId, f.memberId),
            raw`EXISTS (SELECT 1 FROM ${t.expenseSplits} WHERE ${t.expenseSplits.expenseId} = ${t.expenses.id} AND ${t.expenseSplits.memberId} = ${f.memberId})`,
          )!,
        );
      }
      const rows = await db
        .select()
        .from(t.expenses)
        .where(and(...clauses))
        .orderBy(desc(t.expenses.paidAt), desc(t.expenses.createdAt));
      return withSplits(rows);
    },
    /**
     * Every live expense the user has a share in, across every ledger they are
     * still a member of. Feeds lifetime analytics. Returns the user's own split
     * amount alongside the expense, because that - not the total - is what they
     * actually spent.
     */
    async listExpenseSharesForUser(userId: string) {
      return db
        .select({
          expenseId: t.expenses.id,
          ledgerId: t.expenses.ledgerId,
          description: t.expenses.description,
          categoryId: t.expenses.categoryId,
          paidAt: t.expenses.paidAt,
          ledgerName: t.ledgers.name,
          total: t.expenses.total,
          share: t.expenseSplits.amount,
          payerMemberId: t.expenses.payerMemberId,
          memberId: t.ledgerMembers.id,
        })
        .from(t.expenses)
        .innerJoin(t.expenseSplits, eq(t.expenseSplits.expenseId, t.expenses.id))
        .innerJoin(t.ledgerMembers, eq(t.ledgerMembers.id, t.expenseSplits.memberId))
        .innerJoin(t.ledgers, eq(t.ledgers.id, t.expenses.ledgerId))
        .where(
          and(
            eq(t.ledgerMembers.userId, userId),
            isNull(t.expenses.deletedAt),
            isNull(t.ledgerMembers.deletedAt),
            isNull(t.ledgers.deletedAt),
          ),
        )
        .orderBy(desc(t.expenses.paidAt), desc(t.expenses.createdAt));
    },
    insertExpense: (v: Insert<typeof t.expenses>) => db.insert(t.expenses).values(v),
    insertSplits: (v: Insert<typeof t.expenseSplits>[]) => db.insert(t.expenseSplits).values(v),
    /** Splits carry no deleted_at - they live and die with their expense, and the
     *  prior set survives in the revision snapshot. */
    clearSplits: (expenseId: string) => db.delete(t.expenseSplits).where(eq(t.expenseSplits.expenseId, expenseId)),
    updateExpense: (expenseId: string, v: Partial<Insert<typeof t.expenses>>) =>
      db
        .update(t.expenses)
        .set(v)
        .where(and(eq(t.expenses.id, expenseId), isNull(t.expenses.deletedAt))),
    softDeleteExpense: (expenseId: string, at: number) =>
      db
        .update(t.expenses)
        .set({ deletedAt: at, updatedAt: at })
        .where(and(eq(t.expenses.id, expenseId), isNull(t.expenses.deletedAt))),
    /** Undo's write path: unlike `updateExpense`, not guarded by isNull(deletedAt) -
     *  undo must be able to reach past a soft-delete to un-delete the row, which
     *  is the one legitimate reason a write here skips that guard. */
    restoreExpense: (expenseId: string, v: Partial<Insert<typeof t.expenses>>) =>
      db.update(t.expenses).set(v).where(eq(t.expenses.id, expenseId)),
    insertRevision: (v: Insert<typeof t.expenseRevisions>) => db.insert(t.expenseRevisions).values(v),
    async listRevisions(expenseId: string) {
      return db
        .select()
        .from(t.expenseRevisions)
        .where(eq(t.expenseRevisions.expenseId, expenseId))
        .orderBy(desc(t.expenseRevisions.revisedAt));
    },
    /** One revision, scoped to its expense - the expense id is part of the lookup
     *  so a revision id from another expense cannot be restored onto this one. */
    async findRevision(expenseId: string, revisionId: string) {
      const [row] = await db
        .select()
        .from(t.expenseRevisions)
        .where(and(eq(t.expenseRevisions.id, revisionId), eq(t.expenseRevisions.expenseId, expenseId)))
        .limit(1);
      return row;
    },
    /**
     * Folds a guest's history onto a real member: every live expense where the
     * guest is payer or a participant is reassigned to `targetMemberId`, each
     * touched expense gets a revision snapshot first (same mechanism as any
     * edit - ADR 0005 makes any member's edit undoable), and the guest member
     * row is soft-deleted. One D1 batch - a half-applied merge would leave some
     * expenses on the guest and some on the target (CLAUDE.md watch-item).
     *
     * `expense_splits` has a unique (expense_id, member_id) index, so a guest
     * and the target can't both hold a split row on the same expense after the
     * merge: when both are already participants there, their amounts are
     * summed onto the target's row and the guest's row is dropped. Net
     * positions are derived by summing split amounts (src/server/balances.ts),
     * so this preserves the combined total exactly.
     */
    async mergeGuestIntoMember(ledgerId: string, guestMemberId: string, targetMemberId: string, revisedBy: string) {
      const touched = await withSplits(
        await db
          .select()
          .from(t.expenses)
          .where(
            and(
              eq(t.expenses.ledgerId, ledgerId),
              isNull(t.expenses.deletedAt),
              or(
                eq(t.expenses.payerMemberId, guestMemberId),
                raw`EXISTS (SELECT 1 FROM ${t.expenseSplits} WHERE ${t.expenseSplits.expenseId} = ${t.expenses.id} AND ${t.expenseSplits.memberId} = ${guestMemberId})`,
              )!,
            ),
          ),
      );

      const now = Date.now();
      const stmts: BatchItem<"sqlite">[] = [];
      for (const expense of touched) {
        stmts.push(
          db.insert(t.expenseRevisions).values({
            id: uuidv7(),
            expenseId: expense.id,
            snapshot: JSON.stringify(expense),
            revisedBy,
            revisedAt: now,
          }),
        );

        const patch: Partial<Insert<typeof t.expenses>> = { updatedAt: now };
        if (expense.payerMemberId === guestMemberId) patch.payerMemberId = targetMemberId;
        stmts.push(db.update(t.expenses).set(patch).where(eq(t.expenses.id, expense.id)));

        const guestSplit = expense.splits.find((s) => s.memberId === guestMemberId);
        if (guestSplit) {
          const targetSplit = expense.splits.find((s) => s.memberId === targetMemberId);
          if (targetSplit) {
            stmts.push(
              db
                .update(t.expenseSplits)
                .set({ amount: targetSplit.amount + guestSplit.amount })
                .where(eq(t.expenseSplits.id, targetSplit.id)),
            );
            stmts.push(db.delete(t.expenseSplits).where(eq(t.expenseSplits.id, guestSplit.id)));
          } else {
            stmts.push(
              db.update(t.expenseSplits).set({ memberId: targetMemberId }).where(eq(t.expenseSplits.id, guestSplit.id)),
            );
          }
        }
      }
      stmts.push(db.update(t.ledgerMembers).set({ deletedAt: now }).where(eq(t.ledgerMembers.id, guestMemberId)));

      await db.batch(stmts as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    },

    // ---- settlements -----------------------------------------------------
    async listSettlements(ledgerId: string) {
      return db
        .select()
        .from(t.settlements)
        .where(and(eq(t.settlements.ledgerId, ledgerId), isNull(t.settlements.deletedAt)))
        .orderBy(desc(t.settlements.declaredAt));
    },
    insertSettlement: (v: Insert<typeof t.settlements>) => db.insert(t.settlements).values(v),
    /**
     * Bulk settle's write. Writes nothing when an identical live settlement was
     * declared in the last 60 s, so two bulk calls planned from the same state
     * cannot both land. The result's `meta.changes` says whether this row was written.
     */
    // shortcut: 60 s identical-row window guards double submit, use an idempotency key if bulk settle ever needs exact-once
    // drizzle emits an explicit column list from schema key order, so the SELECT must
    // match it positionally: id, ledger_id, from_member_id, to_member_id, amount, currency,
    // method, note, declared_by, declared_at, acknowledged_at, deleted_at, deleted_by.
    // drizzle's d1 batch cannot take a bare db.run with params.
    insertSettlementOnce: (v: Insert<typeof t.settlements>) =>
      db.insert(t.settlements)
        .select(raw`SELECT ${v.id}, ${v.ledgerId}, ${v.fromMemberId}, ${v.toMemberId}, ${v.amount}, 'INR', ${v.method}, ${v.note}, ${v.declaredBy}, ${v.declaredAt}, NULL, NULL, NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM settlements
          WHERE ledger_id = ${v.ledgerId} AND from_member_id = ${v.fromMemberId} AND to_member_id = ${v.toMemberId}
            AND amount = ${v.amount} AND method = ${v.method} AND declared_by = ${v.declaredBy}
            AND deleted_at IS NULL AND declared_at > ${v.declaredAt - 60_000}
        )`),
    acknowledgeSettlement: (id: string, at: number) =>
      db
        .update(t.settlements)
        .set({ acknowledgedAt: at })
        .where(and(eq(t.settlements.id, id), isNull(t.settlements.deletedAt))),
    softDeleteSettlement: (id: string, at: number, by: string) =>
      db
        .update(t.settlements)
        .set({ deletedAt: at, deletedBy: by })
        .where(and(eq(t.settlements.id, id), isNull(t.settlements.deletedAt))),

    // ---- categories ------------------------------------------------------
    async listCategories() {
      return db.select().from(t.categories).where(isNull(t.categories.deletedAt)).orderBy(t.categories.name);
    },
    insertCategory: (v: Insert<typeof t.categories>) => db.insert(t.categories).values(v),
    softDeleteCategory: (id: string, at: number) =>
      db
        .update(t.categories)
        .set({ deletedAt: at })
        // Seeded rows are structural: the charts and the NL parser both assume
        // "Other" exists. Removing a default is not a thing the admin panel does.
        .where(and(eq(t.categories.id, id), eq(t.categories.isDefault, false), isNull(t.categories.deletedAt))),

    // ---- activity --------------------------------------------------------
    //
    // The three helpers below deliberately return rows the ordinary helpers
    // hide: soft-deleted expenses, and members who have left. That is the whole
    // point of an activity feed - "Bob deleted Dinner" and "Cy left" are events,
    // and a feed that silently omits them is lying about what happened.
    //
    // They are named for that single purpose so they cannot be reached for by
    // accident. NOTHING that computes money may call them. Balances read
    // listExpenses/listMembers, which filter, and that is not negotiable.

    /** Includes soft-deleted expenses. Never feed this to a balance. */
    async listExpensesForActivity(ledgerId: string) {
      return db.select().from(t.expenses).where(eq(t.expenses.ledgerId, ledgerId)).orderBy(desc(t.expenses.createdAt));
    },
    /** Includes removed settlements. Never feed this to a balance. */
    async listSettlementsForActivity(ledgerId: string) {
      return db
        .select()
        .from(t.settlements)
        .where(eq(t.settlements.ledgerId, ledgerId))
        .orderBy(desc(t.settlements.declaredAt));
    },
    /** Includes members who have left. Never feed this to a balance. */
    async listMembersForActivity(ledgerId: string) {
      return db
        .select()
        .from(t.ledgerMembers)
        .where(and(eq(t.ledgerMembers.ledgerId, ledgerId), isNull(t.ledgerMembers.deletedAt)))
        .orderBy(t.ledgerMembers.joinedAt);
    },
    /** Every revision on this ledger, with the description of what was revised. */
    async listRevisionsForActivity(ledgerId: string) {
      return db
        .select({ revision: t.expenseRevisions, description: t.expenses.description })
        .from(t.expenseRevisions)
        .innerJoin(t.expenses, eq(t.expenses.id, t.expenseRevisions.expenseId))
        .where(eq(t.expenses.ledgerId, ledgerId))
        .orderBy(desc(t.expenseRevisions.revisedAt));
    },

    // ---- comments --------------------------------------------------------
    async listComments(expenseId: string) {
      return db
        .select({ comment: t.comments, author: t.users })
        .from(t.comments)
        .innerJoin(t.users, eq(t.users.id, t.comments.authorUserId))
        .where(and(eq(t.comments.expenseId, expenseId), isNull(t.comments.deletedAt)))
        .orderBy(asc(t.comments.createdAt));
    },
    async listLedgerComments(ledgerId: string) {
      return db
        .select({ comment: t.comments, author: t.users })
        .from(t.comments)
        .innerJoin(t.users, eq(t.users.id, t.comments.authorUserId))
        .where(and(eq(t.comments.ledgerId, ledgerId), isNull(t.comments.deletedAt)))
        .orderBy(desc(t.comments.createdAt));
    },
    async findComment(id: string) {
      const [row] = await db
        .select()
        .from(t.comments)
        .where(and(eq(t.comments.id, id), isNull(t.comments.deletedAt)))
        .limit(1);
      return row;
    },
    insertComment: (v: Insert<typeof t.comments>) => db.insert(t.comments).values(v),
    softDeleteComment: (id: string, at: number) =>
      db
        .update(t.comments)
        .set({ deletedAt: at })
        .where(and(eq(t.comments.id, id), isNull(t.comments.deletedAt))),

    // ---- recurring series ------------------------------------------------
    async listSeries(ledgerId: string) {
      return db
        .select()
        .from(t.recurringSeries)
        .where(and(eq(t.recurringSeries.ledgerId, ledgerId), isNull(t.recurringSeries.deletedAt)))
        .orderBy(desc(t.recurringSeries.createdAt));
    },
    async findSeries(id: string) {
      const [row] = await db
        .select()
        .from(t.recurringSeries)
        .where(and(eq(t.recurringSeries.id, id), isNull(t.recurringSeries.deletedAt)))
        .limit(1);
      return row;
    },
    /**
     * Every live, unpaused series that owes at least one occurrence, on a ledger
     * that is neither archived nor deleted. This is the catch-up work list after
     * downtime - the alarm handler drains it, and the unique index on
     * (series_id, occurrence_at) is what makes a replay harmless.
     */
    async listDueSeries(now: number) {
      return db
        .select({ series: t.recurringSeries })
        .from(t.recurringSeries)
        .innerJoin(t.ledgers, eq(t.ledgers.id, t.recurringSeries.ledgerId))
        .where(
          and(
            isNull(t.recurringSeries.deletedAt),
            isNull(t.recurringSeries.pausedAt),
            lte(t.recurringSeries.nextOccurrenceAt, now),
            isNull(t.ledgers.archivedAt),
            isNull(t.ledgers.deletedAt),
          ),
        );
    },
    /**
     * The occurrence instants a series has already generated, including
     * soft-deleted ones. Deliberately NOT filtered by deleted_at: a user who
     * deletes a generated occurrence means "not this one", and catch-up must not
     * helpfully recreate it on the next alarm.
     */
    async listSeriesOccurrences(seriesId: string) {
      const rows = await db
        .select({ occurrenceAt: t.expenses.occurrenceAt })
        .from(t.expenses)
        .where(eq(t.expenses.seriesId, seriesId));
      return rows.map((r) => r.occurrenceAt).filter((v): v is number => v !== null);
    },
    insertSeries: (v: Insert<typeof t.recurringSeries>) => db.insert(t.recurringSeries).values(v),
    updateSeries: (id: string, v: Partial<Insert<typeof t.recurringSeries>>) =>
      db
        .update(t.recurringSeries)
        .set(v)
        .where(and(eq(t.recurringSeries.id, id), isNull(t.recurringSeries.deletedAt))),
    softDeleteSeries: (id: string, at: number) =>
      db
        .update(t.recurringSeries)
        .set({ deletedAt: at })
        .where(and(eq(t.recurringSeries.id, id), isNull(t.recurringSeries.deletedAt))),

    // ---- push ------------------------------------------------------------
    /** Live subscriptions only - a row the push service has rejected is not one. */
    async listPushSubscriptions(userId: string) {
      return db
        .select()
        .from(t.pushSubscriptions)
        .where(and(eq(t.pushSubscriptions.userId, userId), isNull(t.pushSubscriptions.failedAt)));
    },
    /** Upsert on endpoint: the same browser resubscribing must revive its row,
     *  not collide with the unique index. */
    insertPushSubscription: (v: Insert<typeof t.pushSubscriptions>) =>
      db
        .insert(t.pushSubscriptions)
        .values(v)
        .onConflictDoUpdate({
          target: t.pushSubscriptions.endpoint,
          set: { userId: v.userId, p256dh: v.p256dh, auth: v.auth, failedAt: null },
        }),
    markPushFailed: (endpoint: string, at: number) =>
      db.update(t.pushSubscriptions).set({ failedAt: at }).where(eq(t.pushSubscriptions.endpoint, endpoint)),
    deletePushSubscription: (endpoint: string, userId: string) =>
      db
        .delete(t.pushSubscriptions)
        .where(and(eq(t.pushSubscriptions.endpoint, endpoint), eq(t.pushSubscriptions.userId, userId))),

    // ---- nudges ----------------------------------------------------------
    /** When this pair was last nudged, for the server-side rate limit. */
    async lastNudgeAt(fromUserId: string, toUserId: string) {
      const [row] = await db
        .select({ sentAt: t.nudges.sentAt })
        .from(t.nudges)
        .where(and(eq(t.nudges.fromUserId, fromUserId), eq(t.nudges.toUserId, toUserId)))
        .orderBy(desc(t.nudges.sentAt))
        .limit(1);
      return row?.sentAt;
    },
    insertNudge: (v: Insert<typeof t.nudges>) => db.insert(t.nudges).values(v),

    // ---- instance state --------------------------------------------------
    async getInstanceState(key: string) {
      const [row] = await db.select().from(t.instanceState).where(eq(t.instanceState.key, key)).limit(1);
      return row?.value;
    },
    setInstanceState: (key: string, value: string, at: number) =>
      db
        .insert(t.instanceState)
        .values({ key, value, updatedAt: at })
        .onConflictDoUpdate({ target: t.instanceState.key, set: { value, updatedAt: at } }),
  };

  async function withSplits(rows: (typeof t.expenses.$inferSelect)[]) {
    if (rows.length === 0) return [];
    const splits = await db
      .select()
      .from(t.expenseSplits)
      .where(
        inArray(
          t.expenseSplits.expenseId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(t.expenseSplits.sortOrder);
    return rows.map((r) => ({ ...r, splits: splits.filter((s) => s.expenseId === r.id) }));
  }
}

export type Db = ReturnType<typeof createDb>;
