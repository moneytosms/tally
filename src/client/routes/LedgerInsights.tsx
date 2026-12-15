import { useParams } from "react-router";
import { Amount, Button, Card, EmptyState, ScreenSkeleton, SectionHeading } from "~/client/components/ui";
import { MonthlyAmounts } from "./MonthlyAmounts";
import { useLedgerInsights, type LedgerInsights as LedgerInsightsData } from "~/client/lib/queries";
import { CategoryList } from "~/client/components/CategoryList";
import { t } from "~/client/i18n";

function Body({ data }: { data: LedgerInsightsData }) {
  return (
    <>
      <Card className="mb-4">
        {/* The one hero amount on this screen. */}
        <Amount paise={data.totals.spent} label={t("insights.ledgerSpent")} tone="neutral" hero />
        <div className="mt-3 border-t pt-2.5 text-[13px]" style={{ borderColor: "var(--line)", color: "var(--ink-3)" }}>
          {t("insights.expenseCount", { count: data.totals.expenseCount })}
        </div>
      </Card>

      {data.byCategory.length > 0 && (
        <section>
          <SectionHeading>{t("insights.byCategory")}</SectionHeading>
          <Card>
            <CategoryList categories={data.byCategory} itemLabel={t("expense.total")} />
          </Card>
        </section>
      )}

      <MonthlyAmounts months={data.byMonth} />

      {data.byMember.length > 0 && (
        <section>
          <SectionHeading>{t("insights.byMember")}</SectionHeading>
          <Card>
            <ul className="divide-y divide-[var(--line)]">
              {data.byMember.map(({ memberId, nickname, paid, share }) => (
                <li key={memberId} className="grid grid-cols-2 items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-3">
                  <span className="col-span-2 text-[15px] font-medium wrap-anywhere sm:col-span-1">
                    {nickname || t("insights.unnamedMember")}
                  </span>
                  <Amount
                    paise={paid}
                    label={t("insights.paid")}
                    tone="neutral"
                    stack
                    className="sm:justify-self-end sm:!items-end"
                  />
                  <Amount
                    paise={share}
                    label={t("insights.share")}
                    tone="neutral"
                    stack
                    className="justify-self-end !items-end"
                  />
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </>
  );
}

export function LedgerInsights() {
  const { ledgerId = "" } = useParams();
  const insights = useLedgerInsights(ledgerId);

  return (
    <>
      {insights.isPending ? (
        <ScreenSkeleton />
      ) : insights.error ? (
        <EmptyState
          title={t("error.generic")}
          body={t("error.network")}
          action={
            <Button size="sm" variant="ghost" onClick={() => insights.refetch()}>
              {t("action.retry")}
            </Button>
          }
        />
      ) : insights.data.totals.expenseCount === 0 ? (
        <EmptyState title={t("empty.insights")} body={t("empty.insightsBody")} />
      ) : (
        <Body data={insights.data} />
      )}
    </>
  );
}

export default LedgerInsights;
