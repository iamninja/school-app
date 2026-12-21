"use client";

import * as React from "react";
import { BookOpenIcon } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PortalHistoryDialog } from "@/components/portal-history-dialog";
import { splitHomework } from "@/lib/homework/recent";
import type { HomeworkSummary } from "@/lib/types/database";

export interface PortalHomeworkLabels {
  title: string;
  /** The button that opens the older homework. */
  history: string;
  historyTitle: string;
  /** No homework at all. */
  empty: string;
  /** Only older homework, nothing recent. */
  noRecent: string;
}

/**
 * The student/parent homework card: pinned and recent homework inline,
 * anything more than two weeks old behind the history button
 * (lib/homework/recent.ts).
 */
export function PortalHomeworkCard({
  homework,
  labels,
  renderRow,
}: {
  homework: HomeworkSummary[];
  labels: PortalHomeworkLabels;
  renderRow: (item: HomeworkSummary) => React.ReactNode;
}) {
  const { current, older } = splitHomework(homework, (item) => item);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <BookOpenIcon className="size-4 text-brand" aria-hidden="true" />
          {labels.title}
        </CardTitle>
        {older.length > 0 ? (
          <PortalHistoryDialog triggerLabel={labels.history} title={labels.historyTitle}>
            {older.map((item) => (
              <React.Fragment key={item.id}>{renderRow(item)}</React.Fragment>
            ))}
          </PortalHistoryDialog>
        ) : null}
      </CardHeader>
      <CardContent>
        {current.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {homework.length === 0 ? labels.empty : labels.noRecent}
          </p>
        ) : (
          <div className="space-y-2">
            {current.map((item) => (
              <React.Fragment key={item.id}>{renderRow(item)}</React.Fragment>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
