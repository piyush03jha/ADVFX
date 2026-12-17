import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Confirm Custom Request",
  robots: { index: false, follow: false },
};

export default function CustomConfirmationLayout({ children }: { children: React.ReactNode }) {
  return children;
}
