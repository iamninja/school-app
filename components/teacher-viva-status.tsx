"use client";

import * as React from "react";
import { CheckCircle2Icon, CopyIcon, RefreshCwIcon, XCircleIcon } from "lucide-react";

import {
  getVivaStatusAction,
  testVivaConnectionAction,
  type VivaConnectionTest,
  type VivaLogSummary,
  type VivaStatusView,
} from "@/app/protected/teacher/viva-status-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/expected-error";

function formatWhen(value: string): string {
  return new Date(value).toLocaleString("el-GR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

/**
 * Read-only "Online payments (Viva)" card. The credentials are environment
 * variables on the deployment (Vercel), deliberately not editable here:
 * they decide where families' money goes.
 */
export function TeacherVivaStatus() {
  const [status, setStatus] = React.useState<VivaStatusView | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [test, setTest] = React.useState<VivaConnectionTest | null>(null);
  const [isTesting, setIsTesting] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setStatus(await getVivaStatusAction());
      setLoadError(null);
    } catch (error: unknown) {
      setLoadError(getErrorMessage(error, "Could not load the Viva status"));
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    getVivaStatusAction()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(error, "Could not load the Viva status"));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runTest = async () => {
    setIsTesting(true);
    setTest(null);
    try {
      setTest(await testVivaConnectionAction());
    } catch (error: unknown) {
      setTest({ ok: false, error: getErrorMessage(error, "Test failed") });
    } finally {
      setIsTesting(false);
      void load();
    }
  };

  const copyWebhookUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked - the URL is on screen to copy by hand.
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Online payments (Viva)</CardTitle>
        {status ? (
          status.configured ? (
            <Badge variant={status.environment === "live" ? "default" : "secondary"}>
              {status.environment === "live" ? "Live" : "Demo"}
            </Badge>
          ) : (
            <Badge variant="outline">Not configured</Badge>
          )
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          Read-only. The Viva keys are environment variables on the deployment
          (Vercel → Settings → Environment Variables), not stored in Modus, so a
          teacher login alone can never change where payments go.
        </p>

        {loadError ? <p className="text-destructive">{loadError}</p> : null}
        {!status && !loadError ? <p className="text-muted-foreground">Loading...</p> : null}

        {status ? (
          <>
            {!status.configured ? (
              <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="font-medium">Online payments are off on this deployment.</p>
                {status.missing.length > 0 ? (
                  <p className="text-muted-foreground">
                    Missing: {status.missing.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-muted-foreground">Environment</dt>
              <dd>
                {status.environment === "live"
                  ? "Live - real payments"
                  : status.environment === "demo"
                    ? "Demo - test cards only"
                    : "-"}
              </dd>
              <dt className="text-muted-foreground">Merchant ID</dt>
              <dd className="font-mono">{status.merchantIdMasked ?? "-"}</dd>
              <dt className="text-muted-foreground">Payment source</dt>
              <dd className="font-mono">{status.sourceCode ?? "-"}</dd>
              <dt className="text-muted-foreground">Last webhook</dt>
              <dd>
                {status.lastWebhook
                  ? `${formatWhen(status.lastWebhook.createdAt)}${
                      status.lastWebhook.success ? "" : " (failed)"
                    }`
                  : "Never received"}
              </dd>
              <dt className="text-muted-foreground">Last error</dt>
              <dd>
                <LastFailure entry={status.lastFailure} />
              </dd>
            </dl>

            <div className="space-y-1">
              <p className="text-muted-foreground">
                Webhook URL (Viva → Settings → API Access → Webhooks; events
                Transaction Payment Created, Transaction Failed, Order Cancelled):
              </p>
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
                <code className="min-w-0 flex-1 truncate text-xs">{status.webhookUrl}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Copy webhook URL"
                  onClick={() => void copyWebhookUrl(status.webhookUrl)}
                >
                  <CopyIcon className="size-4" aria-hidden="true" />
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!status.configured || isTesting}
                onClick={() => void runTest()}
              >
                <RefreshCwIcon
                  className={`size-4 ${isTesting ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {isTesting ? "Testing..." : "Test connection"}
              </Button>
              {test ? (
                test.ok ? (
                  <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2Icon className="size-4" aria-hidden="true" />
                    Connected ({test.durationMs} ms)
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-destructive">
                    <XCircleIcon className="size-4" aria-hidden="true" />
                    {test.error}
                  </span>
                )
              ) : null}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function LastFailure({ entry }: { entry: VivaLogSummary | null }) {
  if (!entry) return <>None</>;
  return (
    <span className="break-words">
      {formatWhen(entry.createdAt)} · {entry.kind}
      {entry.httpStatus ? ` · HTTP ${entry.httpStatus}` : ""}
      {entry.error ? ` · ${entry.error}` : ""}
    </span>
  );
}
