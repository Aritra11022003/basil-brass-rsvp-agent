import { BrandMark } from "./brand-mark";
import { MobileNav } from "./mobile-nav";
import { NotificationsMenu } from "./notifications-menu";
import { ProfileMenu } from "./profile-menu";
import { ThemeToggle } from "./theme-toggle";
import { TopNav } from "./top-nav";

/** Topmost bar: brand + primary navigation on the left, utilities on the right. */
export function GlobalBar() {
  return (
    <header className="border-border bg-background border-b">
      <div className="flex h-[68px] items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-2 sm:gap-6">
          <MobileNav />
          <BrandMark />
          <TopNav className="hidden md:block" />
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <NotificationsMenu />
          <ThemeToggle />
          <ProfileMenu />
        </div>
      </div>
    </header>
  );
}
