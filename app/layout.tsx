export const metadata = {
  title: "Job Radar MCP",
  description: "Fresh jobs straight from company hiring systems, for Claude, Cursor and any MCP client.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
