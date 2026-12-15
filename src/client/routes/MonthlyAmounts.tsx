import { Suspense } from "react";
import { ChartFallback, MonthChart } from "~/client/components/charts";
import { Amount, Card, SectionHeading, focusRing } from "~/client/components/ui";
import { t } from "~/client/i18n";
import type { Insights } from "~/client/lib/queries";

const monthName = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

export function MonthlyAmounts({ months }: { months: Insights["byMonth"] }) {
  if (months.length < 2) return null;
  return (
    <section>
      <SectionHeading>{t("insights.byMonth")}</SectionHeading>
      <Card>
        <Suspense fallback={<ChartFallback height={180} />}>
          <MonthChart data={months} />
        </Suspense>
        <details>
          <summary className={`cursor-pointer py-3 text-[14px] ${focusRing}`}>{t("insights.monthValues")}</summary>
          <ul className="divide-y divide-[var(--line)]">
            {months.map(({ month, spent }) => (
              <li key={month} className="py-2">
                <Amount
                  label={monthName.format(new Date(month + "-01T00:00:00Z"))}
                  paise={spent}
                  tone="neutral"
                  className="w-full justify-between"
                />
              </li>
            ))}
          </ul>
        </details>
      </Card>
    </section>
  );
}
