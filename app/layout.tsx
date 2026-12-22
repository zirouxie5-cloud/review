import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: '跨层级持续设计判断工作台',
  description:
    '以项目设计画布为载体，融合 AI 多专家协同分析，连接个人、团队、客户与专业评审，辅助设计师持续进行方案判断、设计取舍与迭代验证',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                AI
              </span>
              <div>
                <div className="text-sm font-semibold leading-tight text-slate-900">
                  跨层级持续设计判断工作台
                </div>
                <div className="text-[11px] text-slate-500">
                  设计画布 · 动态标准 · 多专家评审 · 跨层级决策 · 持续迭代
                </div>
              </div>
            </Link>

            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="hidden rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600 sm:inline-block">
                浏览器本地存储 (IndexedDB)
              </span>
              <Link
                href="/"
                className="rounded-md px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                项目列表
              </Link>
            </div>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
