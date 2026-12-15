// Add or edit an expense. SPEC §10: category chips up front, structured form,
// always visible, never behind a toggle. The natural-language quick-add line
// (issue #33) is gone - its grammar was never specified (SPEC §13) and it
// mostly got in the way rather than saving taps.
//
// One form, two modes: pass `expense` and it PATCHes instead of POSTing. A
// second copy of this file would be a second place for the rounding rule and
// the split validation to drift.
import { useId, useMemo, useState } from "react";
import { useParams } from "react-router";
import { Button, Field, Icon, Input, Rupees, Segmented, Select, pushToast } from "~/client/components/ui";
import { focusRing } from "~/client/components/ui/focus";
import { formatRelative } from "~/client/lib/format";
import {
  SplitEditor,
  paiseToRupeeString,
  preview,
  remainingToAllocate,
  rupeesToPaise,
  splitValues,
  type SplitParticipant,
} from "~/client/components/SplitEditor";
import { ParticipantPicker } from "~/client/components/ParticipantPicker";
import {
  useCategories,
  useCreateExpense,
  useLedgers,
  useMe,
  useMembers,
  useOnline,
  useUpdateExpense,
  type Expense,
  type LedgerSummary,
} from "~/client/lib/queries";
import { ApiError } from "~/client/lib/api";
import { t } from "~/client/i18n";
import { formatPaise, type Paise, type SplitMode } from "~/shared/money";

/** A stored expense as the editor needs it: the wire carries each split's raw
 *  `inputValue` so the form reopens exactly as the user left it. Splits are
 *  STORED resolved - nothing here recomputes an amount from a weight. */
export type EditableExpense = Omit<Expense, "splits"> & {
  splits: Array<{ memberId: string; amount: Paise; inputValue: number | null }>;
};

/** Local calendar day, not UTC - an expense added at 1am is still today's. */
const todayLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const dayOf = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** Stored input values back into the text the editor showed. Only the modes that
 *  have per-participant input; `equal` has none. */
function rawFromSplits(expense: EditableExpense): Record<string, string> {
  if (expense.mode === "equal") return {};
  return Object.fromEntries(
    expense.splits.map((s) => [
      s.memberId,
      s.inputValue === null
        ? ""
        : expense.mode === "exact"
          ? paiseToRupeeString(expense.total < 0 ? -s.inputValue : s.inputValue)
          : String(s.inputValue),
    ]),
  );
}

type ExpenseFormProps = {
  onDone: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  expense?: EditableExpense;
  ledgerId?: string;
};

export default function ExpenseForm(props: ExpenseFormProps) {
  const params = useParams();
  const ledgers = useLedgers();
  const active = (ledgers.data ?? []).filter((l) => l.archivedAt === null);
  // Capture a default ONCE, including when the list first arrives asynchronously.
  // Never let a reorder, archive or route refetch redirect a draft.
  const [ledgerId, setLedgerId] = useState(
    props.expense?.ledgerId || props.ledgerId || params.ledgerId || active[0]?.id,
  );
  if (!ledgerId) {
    if (active[0]) setLedgerId(active[0].id);
    if (ledgers.isPending) return <p>{t("expense.ledger")}</p>;
    return (
      <Button variant="ghost" onClick={() => ledgers.refetch()}>
        {t("action.retry")}
      </Button>
    );
  }
  return (
    <Draft
      {...props}
      ledgerId={ledgerId}
      active={active}
      setLedgerId={setLedgerId}
      ledgerName={ledgers.data?.find((l) => l.id === ledgerId)?.name}
    />
  );
}

function Draft({
  onDone,
  onDirtyChange,
  expense,
  ledgerId,
  active,
  setLedgerId,
  ledgerName,
}: ExpenseFormProps & {
  ledgerId: string;
  active: LedgerSummary[];
  setLedgerId: (id: string) => void;
  ledgerName?: string;
}) {
  const me = useMe();
  const available = active.some((l) => l.id === ledgerId);
  const messageId = useId();
  const members = useMembers(ledgerId);
  const categories = useCategories();
  const create = useCreateExpense(ledgerId);
  const update = useUpdateExpense(ledgerId, expense?.id ?? "");
  const save = expense ? update : create;

  const [description, setDescription] = useState(expense?.description ?? "");
  const [refund, setRefund] = useState((expense?.total ?? 0) < 0);
  const [amountRaw, setAmountRaw] = useState(expense ? paiseToRupeeString(Math.abs(expense.total)) : "");
  const [date, setDate] = useState(expense ? dayOf(expense.paidAt) : todayLocal);
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [payerId, setPayerId] = useState(expense?.payerMemberId ?? "");
  const [participantIds, setParticipantIds] = useState<string[]>(expense?.splits.map((s) => s.memberId) ?? []);
  const [categoryId, setCategoryId] = useState<string | null>(expense?.categoryId ?? null);
  const [mode, setMode] = useState<SplitMode>(expense?.mode ?? "equal");
  const [raw, setRaw] = useState<Record<string, string>>(expense ? rawFromSplits(expense) : {});
  const [showDetails, setShowDetails] = useState(false);
  const [failure, setFailure] = useState("");
  // Any edit makes the last save error stale: drop it so it does not outlive the fix.
  const touch = () => {
    setFailure("");
    onDirtyChange?.(true);
  };
  const online = useOnline();
  const [allCategories, setAllCategories] = useState(false);
  const choices = categories.data ?? [];
  const shown = choices.filter((c, i) => allCategories || i < 3 || c.id === categoryId);

  const roster = useMemo(() => (members.data ?? []).filter((m) => m.leftAt === null), [members.data]);
  const [seeded, setSeeded] = useState(Boolean(expense));
  // Rounding depends on participant order. Seed only once, then keep the draft
  // even if a background fetch reorders the roster or removes someone.
  if (!seeded && me.data && roster.length) {
    setSeeded(true);
    setParticipantIds(roster.map((m) => m.id));
    setPayerId(roster.find((m) => m.userId === me.data?.id)?.id ?? roster[0]?.id ?? "");
  }

  function switchLedger(id: string) {
    if (id === ledgerId || !window.confirm(t("expense.changeLedger"))) return;
    touch();
    setLedgerId(id);
    setSeeded(false);
    setPayerId("");
    setParticipantIds([]);
    setRaw({});
    setMode("equal");
  }

  const byId = new Map(roster.map((m) => [m.id, m]));
  const participants: SplitParticipant[] = participantIds.flatMap((id) => {
    const m = byId.get(id);
    return m ? [{ memberId: id, name: m.nickname }] : [];
  });

  const memberMissing =
    seeded && !!members.data && ((!!payerId && !byId.has(payerId)) || participants.length !== participantIds.length);
  const magnitude = rupeesToPaise(amountRaw);
  const total = magnitude === null || magnitude < 0 ? null : refund ? -magnitude : magnitude;
  const payerIndex = participants.findIndex((p) => p.memberId === payerId);
  const result = preview({ total: total ?? 0, mode, payerIndex, participants, raw });
  const remaining = remainingToAllocate({ total: total ?? 0, mode, payerIndex, participants, raw });
  function validationError() {
    if (!available) return t("expense.unavailable");
    if (members.isError && !members.data) return t("error.network");
    if (memberMissing) return t("expense.reviewRoster");
    if (total === null || total === 0) return t("expense.reasonAmount");
    if (!description.trim()) return t("expense.reasonDescription");
    if (!date) return t("expense.reasonDate");
    if (!payerId) return t("expense.choosePayer");
    return "error" in result ? result.error : "";
  }
  const reason = save.isPending ? "" : validationError();
  const blocked = Boolean(reason) || save.isPending;
  const dateMs = new Date(`${date}T00:00`).getTime();
  const notesText = notes.trim() || t("expense.noNote");
  const detailsSummary = Number.isNaN(dateMs)
    ? notesText
    : t("expense.detailsSummary", { date: formatRelative(dateMs), note: notesText });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked || total === null) return;
    setFailure("");
    const values = splitValues(mode, participants, raw, total);
    try {
      await save.mutateAsync({
        description: description.trim(),
        total,
        paidAtEpochMs: new Date(`${date}T00:00`).getTime(),
        categoryId,
        notes: notes.trim() || null,
        payerMemberId: payerId,
        mode,
        participants: participants.map((p, i) => ({ memberId: p.memberId, value: values?.[i] })),
      });
      pushToast(t(expense ? "expense.saved" : refund ? "expense.refundAdded" : "expense.added"), "success");
      onDirtyChange?.(false);
      onDone();
    } catch (err) {
      // Offline writes fail here and say so. Nothing is queued.
      setFailure(
        err instanceof ApiError && err.code === "offline"
          ? t("offline.body")
          : t(expense ? "expense.editFailed" : "expense.saveFailed"),
      );
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
      <div className="min-h-0 min-w-0 overflow-y-auto px-1 pt-1 pb-2">
        <fieldset disabled={save.isPending} className="min-w-0">
          {!expense && (active.length > 1 || !available) ? (
            <Field label={t("expense.ledger")}>
              <Select value={ledgerId} onChange={(e) => switchLedger(e.target.value)}>
                {!available && (
                  <option value={ledgerId} disabled>
                    {ledgerName ?? t("expense.unavailable")}
                  </option>
                )}
                {active.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <p className="mb-3 text-[15px] font-medium [overflow-wrap:anywhere]">
              {ledgerName
                ? expense
                  ? ledgerName
                  : t("expense.destination", { name: ledgerName })
                : t("expense.unavailable")}
            </p>
          )}
          <div className="mb-3">
            <Segmented
              label={t("expense.kind")}
              options={[
                { value: "expense", label: t("expense.charge") },
                { value: "refund", label: t("expense.refund") },
              ]}
              value={refund ? "refund" : "expense"}
              onChange={(kind) => {
                if ((kind === "refund") === refund) return;
                touch();
                setRefund(kind === "refund");
              }}
            />
          </div>
          {/* Amount first: it is the one field nobody can skip, and it is what the
          per-head line below reacts to. Description second - a name is easier to
          recall once the number is on screen. */}
          <Field
            label={t("expense.amount")}
            error={
              amountRaw.trim() && total === null
                ? t(magnitude !== null && magnitude < 0 ? "expense.unsigned" : "expense.error.amount")
                : undefined
            }
          >
            {/* The ₹ is in the control now, so the "in rupees" caption is redundant. */}
            {/* Inline style, not a class: the Input base class sets text-[16px] and
            the cascade order between two text-size utilities is not guaranteed. */}
            <Rupees
              value={amountRaw}
              onChange={(v) => {
                touch();
                setAmountRaw(v);
              }}
              autoFocus={!expense}
              style={{ fontSize: 28, fontVariantNumeric: "tabular-nums" }}
              className="serif"
            />
          </Field>

          <Field label={t("expense.description")}>
            <Input
              value={description}
              onChange={(e) => {
                touch();
                setDescription(e.target.value);
              }}
              autoComplete="off"
            />
          </Field>

          {/* Always visible, never behind a toggle (SPEC §10) - the category Select
          this replaced lived behind "more details" and mostly went unset. A
          tappable chip is one tap instead of a dropdown open-scroll-pick. */}
          <fieldset className="mb-3 min-w-0">
            <legend className="mb-1.5 text-[13px]" style={{ color: "var(--ink-2)" }}>
              {t("expense.category")}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {[{ id: null, name: t("expense.categoryNone"), icon: "" }, ...shown].map((c) => {
                const on = c.id === categoryId;
                return (
                  <button
                    type="button"
                    key={c.id ?? "none"}
                    aria-pressed={on}
                    onClick={() => {
                      if (!on) {
                        touch();
                        setCategoryId(c.id);
                      }
                    }}
                    className={`chip-press inline-flex min-h-11 min-w-11 items-center gap-1 rounded-[7px] border px-2.5 text-[14px] [overflow-wrap:anywhere] ${focusRing}`}
                    style={{
                      background: on ? "var(--moss-wash)" : "transparent",
                      borderColor: on ? "var(--action)" : "var(--control-edge)",
                      fontWeight: on ? 600 : 400,
                    }}
                  >
                    {on && <Icon name="check" size={14} />}
                    {c.icon && <span aria-hidden="true">{c.icon}</span>}
                    {c.name}
                  </button>
                );
              })}
              {(allCategories || shown.length < choices.length) && (
                <button
                  type="button"
                  className={`min-h-11 px-2 text-[14px] font-medium underline underline-offset-4 ${focusRing}`}
                  aria-expanded={allCategories}
                  onClick={() => setAllCategories(!allCategories)}
                >
                  {t(allCategories ? "expense.fewerCategories" : "expense.allCategories")}
                </button>
              )}
            </div>
          </fieldset>

          {members.isError && !members.data && (
            <Button variant="ghost" onClick={() => members.refetch()}>
              {t("action.retry")}
            </Button>
          )}
          {memberMissing && (
            <Button
              variant="ghost"
              onClick={() => {
                touch();
                if (!byId.has(payerId)) setPayerId("");
                setParticipantIds(participants.map((p) => p.memberId));
                setRaw(Object.fromEntries(Object.entries(raw).filter(([id]) => byId.has(id))));
              }}
            >
              {t("expense.useRoster")}
            </Button>
          )}
          <Field label={t("expense.paidBy")}>
            <Select
              value={payerId}
              onChange={(e) => {
                touch();
                setPayerId(e.target.value);
              }}
            >
              {!byId.has(payerId) && (
                <option value={payerId} disabled>
                  {t("expense.choosePayer")}
                </option>
              )}
              {roster.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nickname}
                </option>
              ))}
            </Select>
          </Field>

          <div className="mb-3">
            <ParticipantPicker
              members={roster.map((m) => ({ id: m.id, name: m.nickname }))}
              selectedIds={participantIds}
              onChange={(ids) => {
                touch();
                setParticipantIds(ids);
                // Values belong to the people who were in the split. Keeping a
                // dropped person's number around means it silently reappears if
                // they are added back, which is not what "I removed them" meant.
                setRaw((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => ids.includes(id))));
              }}
            />
          </div>

          <SplitEditor
            total={total ?? 0}
            mode={mode}
            payerIndex={payerIndex}
            participants={participants}
            raw={raw}
            onModeChange={(m) => {
              touch();
              setMode(m);
            }}
            onRawChange={(r) => {
              touch();
              setRaw(r);
            }}
          />

          {/* Display-only: does not gate save (issue #37) - `blocked` above still owns
          that via `result`. Disappears the instant allocation matches the total. */}
          {remaining && (
            <p
              role="status"
              className="mb-3 text-[13px]"
              style={{ color: remaining.amount < 0 ? "var(--clay)" : "var(--ink-2)" }}
            >
              {/* Offline: the word, never the number (SPEC §10). */}
              {online
                ? t(remaining.amount < 0 ? "expense.overAllocated" : "expense.remainingToAllocate", {
                    amount:
                      remaining.unit === "percent"
                        ? `${Math.abs(remaining.amount)}%`
                        : formatPaise(Math.abs(remaining.amount)),
                  })
                : t(remaining.amount < 0 ? "expense.overAllocatedOffline" : "expense.remainingOffline")}
            </p>
          )}

          {/* Date and notes are right nearly every time - today, nothing to add.
          Category moved out to a chip row above (SPEC §10); these two stay
          behind one tap since they cost nothing there. The collapsed toggle
          says what is hidden, so the default date is visible without opening it. */}
          <div className="mb-3">
            <Button variant="ghost" size="sm" aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? t("expense.lessDetails") : t("expense.moreDetails")}
              {!showDetails && (
                <span className="min-w-0 truncate font-normal" style={{ color: "var(--ink-3)" }}>
                  {detailsSummary}
                </span>
              )}
            </Button>

            {showDetails && (
              <div className="mt-1.5">
                <Field label={t("expense.date")}>
                  <Input
                    type="date"
                    value={date}
                    onChange={(e) => {
                      touch();
                      setDate(e.target.value);
                    }}
                  />
                </Field>

                <Field label={t("expense.notes")}>
                  <Input
                    value={notes}
                    onChange={(e) => {
                      touch();
                      setNotes(e.target.value);
                    }}
                  />
                </Field>
              </div>
            )}
          </div>
        </fieldset>
      </div>
      {/* A sibling of the scrollable fields, not a sticky layer over them. */}
      <div className="shrink-0 border-t px-1 pt-2" style={{ borderColor: "var(--line)" }}>
        <p
          id={messageId}
          aria-live="polite"
          className="mb-2 text-[13px] empty:hidden"
          style={{ color: failure ? "var(--clay)" : "var(--ink-2)" }}
        >
          {failure || reason}
        </p>
        <Button type="submit" disabled={blocked} isLoading={save.isPending} block aria-describedby={messageId}>
          {t(
            failure && !save.isPending
              ? "action.retry"
              : expense
                ? "expense.editSave"
                : refund
                  ? "expense.addRefund"
                  : "expense.add",
          )}
        </Button>
      </div>
    </form>
  );
}
