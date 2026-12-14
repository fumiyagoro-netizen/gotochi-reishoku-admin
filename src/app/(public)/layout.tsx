import type { Metadata } from "next";

// この枠は、フォーム作成機能で作ったフォーム（/f/[slug]）・受賞結果・配信停止の各ページで
// 共通。エントリー受付専用ではないので、見出しやタブ名に「エントリーフォーム」とは出さない
// （エントリーの受付は /entry で、別の見た目）。タブ名は各ページが決める。
export const metadata: Metadata = {
  title: {
    default: "ご当地冷凍食品大賞",
    template: "%s | ご当地冷凍食品大賞",
  },
  description: "日本全国！ご当地冷凍食品大賞",
};

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center">
            <span className="text-white text-lg">G</span>
          </div>
          <p className="text-lg font-bold text-gray-900">ご当地冷凍食品大賞</p>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-8">{children}</main>
      <footer className="border-t border-gray-200 bg-white mt-12">
        <div className="max-w-3xl mx-auto px-4 py-6 text-center text-sm text-gray-500">
          <p>&copy; 一般社団法人未来の食卓</p>
        </div>
      </footer>
    </>
  );
}
