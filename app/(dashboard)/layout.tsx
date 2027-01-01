import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { TopNav } from "@/components/top-nav";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // The provider drives the phone's slide-in menu.
    <SidebarProvider>
      <div className="flex h-svh w-full flex-col overflow-hidden bg-(image:--frame)">
        <TopNav />
        <div className="flex min-h-0 flex-1 gap-3 md:px-2.5 md:pb-2.5">
          <AppSidebar />
          <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto rounded-t-2xl border border-sidebar-border bg-background p-4 md:rounded-2xl md:p-4.5">
            {children}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
