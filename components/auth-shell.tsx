import { PublicFrame } from "@/components/marketing/public-frame";
import { TileBoard } from "@/components/marketing/tile-board";

/**
 * Shared layout for the signed-out screens (sign in, request access, two-step
 * sign-in, set password): sample board on the left from lg up, form card on
 * the right.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <PublicFrame>
      <div className="grid flex-1 gap-4.5 lg:grid-cols-2">
        <div className="hidden flex-col items-center justify-center gap-8 rounded-2xl bg-tray p-10 lg:flex">
          <TileBoard className="w-full max-w-[22rem] xl:max-w-[24rem]" />
          <p className="w-full max-w-[22rem] text-xl leading-snug font-semibold tracking-[-0.03em] xl:max-w-[24rem]">
            Every tile in your shop, counted to the square metre.
          </p>
        </div>
        <div className="flex items-start justify-center py-6 sm:items-center">
          <div className="w-full max-w-md space-y-6 rounded-2xl bg-card p-5 shadow-soft sm:p-7">
            {children}
          </div>
        </div>
      </div>
    </PublicFrame>
  );
}
