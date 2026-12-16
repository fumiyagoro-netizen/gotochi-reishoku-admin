import { notFound } from "next/navigation";
import { loadSitePublicData } from "@/lib/site-public";
import {
  PRIZE_NAME,
  PRIZE_STYLE,
  REGIONS,
  editionRange,
  prefecturePath,
  winnerPath,
  winnersByPrefecture,
  withWidth,
  type SiteWinner,
} from "@/lib/site-public-shared";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-host";
import { siteBase } from "@/lib/site-links";
import { excerpt, pageMeta } from "@/lib/site-meta";
import { SiteFooter, SiteHeader } from "../../_components/site-chrome";
import { EntryCta } from "../../_components/entry-cta";
import { SafeImg } from "../../_components/safe-img";
import { JsonLd, breadcrumbLd } from "../../_components/json-ld";

export const dynamic = "force-dynamic";

/** 新しい回が先、同じ回の中は賞の順 */
function byYearThenPrize(a: SiteWinner, b: SiteWinner): number {
  return b.year - a.year || PRIZE_STYLE[a.prize].rank - PRIZE_STYLE[b.prize].rank || a.id - b.id;
}

async function find(slug: string) {
  const data = await loadSitePublicData();
  const groups = winnersByPrefecture(data.winners);
  const group = groups.find((g) => g.pref.slug === slug && g.winners.length > 0) ?? null;
  return { data, groups, group };
}

/** 「受賞した秋田県の商品は4品です（第2回 3品・第1回 1品）。」のような、データから組み立てる紹介文 */
function summary(prefName: string, list: SiteWinner[]): string {
  const byEdition = [...new Set(list.map((w) => w.edition))]
    .sort((a, b) => b - a)
    .map((e) => `第${e}回 ${list.filter((w) => w.edition === e).length}品`);
  const gps = list.filter((w) => w.prize === "gp");
  const tops = list.filter((w) => w.prize === "top" || w.prize === "gp").length;
  return (
    `日本全国！ご当地冷凍食品大賞で受賞した${prefName}の商品は${list.length}品です` +
    (byEdition.length > 1 ? `（${byEdition.join("・")}）。` : `（${byEdition[0]}）。`) +
    gps.map((w) => `第${w.edition}回のグランプリ「${w.name}」は${prefName}の商品です。`).join("") +
    (tops > 0 ? `最高金賞は${tops}品${gps.length ? "（グランプリを含む）" : ""}。` : "")
  );
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { group } = await find(slug);
  if (!group) return { title: "都道府県から探す" };
  const { pref, winners } = group;
  const top = winners.slice().sort(byYearThenPrize)[0];
  return pageMeta({
    title: `${pref.name}のご当地冷凍食品 受賞商品${winners.length}品`,
    description: excerpt(summary(pref.name, winners), 120),
    path: prefecturePath(pref.slug),
    image: top?.photos[0] ? withWidth(top.photos[0], 1280) : undefined,
  });
}

/** 都道府県ごとの受賞商品。「秋田 ご当地 冷凍食品」のような地域で探す人の行き先 */
export default async function PrefecturePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { data, groups, group } = await find(slug);
  if (!group) notFound();
  const base = await siteBase();
  const top = base || "/";
  const { pref } = group;
  const list = group.winners.slice().sort(byYearThenPrize);
  const path = prefecturePath(pref.slug);

  // 同じ地方のほかの都道府県（受賞商品のある県だけリンクにする）
  const neighbors = groups.filter((g) => g.pref.region === pref.region && g.pref.slug !== pref.slug);

  return (
    <>
      <JsonLd
        data={breadcrumbLd(
          [
            { name: "トップ", path: "/" },
            { name: "都道府県から探す", path: "/prefectures" },
            { name: pref.name, path },
          ],
          PUBLIC_SITE_ORIGIN,
        )}
      />
      <SiteHeader top={top} />
      <div className="yp yp-page">
        <div className="wrap">
          <nav className="wp-crumb" aria-label="現在地">
            <a href={top}>トップ</a><span>›</span>
            <a href={`${base}/prefectures`}>都道府県から探す</a><span>›</span>
            <span>{pref.name}</span>
          </nav>
        </div>
        <div className="wrap yp-head">
          <p className="eyebrow">{REGIONS[pref.region]}</p>
          <h1 className="h2">{pref.name}のご当地冷凍食品</h1>
          <p className="lead">{summary(pref.name, list)}</p>
        </div>

        <div className="wrap">
          <ol className="pf-list">
            {list.map((w) => {
              const style = PRIZE_STYLE[w.prize];
              const href = `${base}${winnerPath(w)}`;
              return (
                <li className="pf-item" key={w.id}>
                  <a className={`ph ph-${w.region ?? 0}${w.photos[0] ? " has-img" : ""}`} href={href} tabIndex={-1} aria-hidden="true">
                    {w.photos[0] ? <SafeImg src={withWidth(w.photos[0], 640)} alt="" loading="lazy" /> : <span className="ph-l">PHOTO</span>}
                  </a>
                  <div className="pf-body">
                    <div className="card-tags">
                      <span className={`badge ${style.cls}`}>{style.label}</span>
                      {w.prize === "gp" && <span className="badge b-gp">グランプリ</span>}
                      <span className="tag">第{w.edition}回 {editionRange(w.year)}</span>
                    </div>
                    <h2><a href={href}>{w.name}</a></h2>
                    <p className="pf-meta">{[w.company, w.prefecture].filter(Boolean).join("｜")}</p>
                    {w.appeal && <p className="pf-appeal">{excerpt(w.appeal, 140)}</p>}
                    <a className="link-more" href={href}>
                      {w.name}（第{w.edition}回 {PRIZE_NAME[w.prize]}）を詳しく見る
                    </a>
                  </div>
                </li>
              );
            })}
          </ol>

          <section className="pf-near">
            <h2>{REGIONS[pref.region]}のほかの都道府県</h2>
            <ul className="pf-chips">
              {neighbors.map((g) =>
                g.winners.length > 0 ? (
                  <li key={g.pref.slug}>
                    <a href={`${base}${prefecturePath(g.pref.slug)}`}>{g.pref.name}<small>{g.winners.length}品</small></a>
                  </li>
                ) : (
                  <li key={g.pref.slug} className="is-empty"><span>{g.pref.name}<small>0品</small></span></li>
                ),
              )}
            </ul>
            <p className="wp-more"><a className="link-more" href={`${base}/prefectures`}>すべての都道府県を見る</a></p>
          </section>
        </div>
      </div>
      <EntryCta data={data} top={top} />
      <SiteFooter data={data} top={top} base={base} />
    </>
  );
}
