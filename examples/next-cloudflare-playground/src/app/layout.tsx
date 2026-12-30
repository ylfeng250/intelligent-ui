import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Intelligent UI · OpenAI-Compatible Live Playground",
  description:
    "Bring your own OpenAI-compatible API key (OpenAI, DeepSeek, OpenRouter, SiliconFlow, Groq, custom) to experience real-time interactive MDX UI powered by intelligent-ui SDK.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
