import type { Metadata } from "next";

// Its own installable app: a separate manifest (own id, start URL and scope),
// so installing it never installs, or is mistaken for, the dashboard.
export const metadata: Metadata = {
  title: "MinTech Data Submitter",
  description: "File every daily report from one shared device — each employee logs in with their own name and password.",
  manifest: "/data_submitor.webmanifest",
  // Its own icon (a clipboard), so it is never mistaken for the dashboard on a home screen.
  icons: { icon: "/icons/submitor/icon-192.png", apple: "/icons/submitor/apple-touch-icon.png" },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "MT Submit" },
  robots: { index: false, follow: false },
};

export default function DataSubmitorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
