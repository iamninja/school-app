"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CalendarCheck, ClipboardCheck, LibraryBig, LogOut, Monitor, MoreVertical, NotebookPen } from "lucide-react";

import { ModusLogo } from "@/components/brand";
import { SantaHat } from "@/components/christmas";
import { RememberChristmas } from "@/components/remember-christmas";
import { NotificationBell } from "@/components/notification-bell";
import { AttendanceSync } from "@/components/teacher-app/attendance-sync";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createClient } from "@/lib/supabase/client";
import { forgetPushDeviceBeforeSignOut } from "@/components/use-push-device";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/teacher-app", label: "Today", icon: CalendarCheck },
  { href: "/teacher-app/homework", label: "Homework", icon: NotebookPen },
  { href: "/teacher-app/assessments", label: "Tests", icon: ClipboardCheck },
  { href: "/teacher-app/library", label: "Library", icon: LibraryBig },
];

/**
 * Phone chrome for the teacher companion: a slim top bar (logo, alerts
 * bell, theme, menu with "Full console" and sign out) and a bottom tab bar
 * within thumb reach.
 * Padding respects the notch/home-indicator safe areas of an installed app.
 */
export function CompanionShell({
  children,
  testsBadge = 0,
  santaHat = false,
}: {
  children: React.ReactNode;
  /** Students who should have taken a test by now and haven't. */
  testsBadge?: number;
  /** Christmas: the Santa hat on the logo (lib/site-season.ts). */
  santaHat?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const handleSignOut = async () => {
    await forgetPushDeviceBeforeSignOut();
    await createClient().auth.signOut();
    router.push("/auth/teacher-login");
  };

  // The lesson screen belongs to Today; everything else matches its own tab.
  const activeHref =
    NAV.find(({ href }) => href !== "/teacher-app" && pathname.startsWith(href))?.href ??
    "/teacher-app";

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <RememberChristmas hat={santaHat} snow={false} />
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-md items-center justify-between px-4">
          <Link href="/teacher-app" aria-label="Modus — Today">
            <span className="relative inline-flex">
              <ModusLogo size={26} variant="compact" priority />
              {santaHat && <SantaHat on="logo" />}
            </span>
          </Link>
          <div className="flex items-center gap-1">
            {/* Teacher alerts land here too, so a swiped-away one stays findable. */}
            <NotificationBell locale="en" />
            <ThemeSwitcher />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Menu">
                  <MoreVertical className="size-5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  {/* A plain anchor: the switch route sets a cookie and redirects. */}
                  <a href="/teacher-app/switch?to=console">
                    <Monitor className="size-4" aria-hidden="true" />
                    Full console
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleSignOut}>
                  <LogOut className="size-4" aria-hidden="true" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <AttendanceSync />
      </header>

      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-24 pt-4">{children}</main>

      <nav
        aria-label="Teacher app"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      >
        <div className="mx-auto grid h-16 w-full max-w-md grid-cols-4">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = activeHref === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 text-xs font-medium",
                  active ? "text-brand" : "text-muted-foreground",
                )}
              >
                <span className="relative">
                  <Icon className="size-5" aria-hidden="true" />
                  {href === "/teacher-app/assessments" && testsBadge > 0 && (
                    <span
                      className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white"
                      aria-label={`${testsBadge} not taken yet`}
                    >
                      {testsBadge > 99 ? "99+" : testsBadge}
                    </span>
                  )}
                </span>
                {label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
