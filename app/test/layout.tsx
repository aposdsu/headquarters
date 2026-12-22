import type { Metadata } from "next";

export const metadata: Metadata = { title: "Test pages" };

export default function TestLayout({ children }: LayoutProps<"/test">) {
  return children;
}
