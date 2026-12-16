import { loadSitePublicData } from "@/lib/site-public";
import { REGIONS, prefecturePath, winnersByPrefecture } from "@/lib/site-public-shared";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-host";
import { siteBase } from "@/lib/site-links";
import { defaultOgImage, pageMeta } from "@/lib/site-meta";
import { SiteFooter, SiteHeader } from "../_components/site-chrome";
import { EntryCta } from "../_components/entry-cta";
import { JsonLd, breadcrumbLd } from "../_components/json-ld";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const { winners } = await loadSitePublicData();
  const withWinners = winnersByPrefecture(winners).filter((g) => g.winners.length > 0).length;
  return pageMeta({
    title: "都道府県から探す",
    description: `日本全国！ご当地冷凍食品大賞の受賞商品${winners.length}品を、都道府県ごとにまとめています（受賞商品のある都道府県は${withWinners}）。`,
    path: "/prefectures",
    image: await defaultOgImage(),
  });
}

/** 都道府県の一覧。地方ごとに、受賞商品のある県へリンクする */
export default async function PrefecturesPage() {
  const base = await siteBase();
  const top = base || "/";
  const data = await loadSitePublicData();
  const groups = winnersByPrefecture(data.winners);
  const withWinners = groups.filter((g) => g.winners.length > 0).length;

  return (
    <>
      <JsonLd
        data={breadcrumbLd(
          [
            { name: "トップ", path: "/" },
            { name: "都道府県から探す", path: "/prefectures" },
          ],
          PUBLIC_SITE_ORIGIN,
        )}
      />
      <SiteHeader top={top} />
      <div className="yp yp-page">
        <div className="wrap">
          <nav className="wp-crumb" aria-label="現在地">
            <a href={top}>トップ</a><span>›</span>
            <span>都道府県から探す</span>
          </nav>
        </div>
        <div className="wrap yp-head">
          <p className="eyebrow">Prefectures</p>
          <h1 className="h2">都道府県から探す</h1>
          <p className="lead">
            日本全国！ご当地冷凍食品大賞の受賞商品{data.winners.length}品を、都道府県ごとにまとめています。受賞商品のある都道府県は{withWinners}です。
          </p>
        </div>
        <div className="wrap pf-index">
          {REGIONS.map((region, i) => (
            <section className="pf-near" key={region}>
              <h2>{region}</h2>
              <ul className="pf-chips">
                {groups
                  .filter((g) => g.pref.region === i)
                  .map((g) =>
                    g.winners.length > 0 ? (
                      <li key={g.pref.slug}>
                        <a href={`${base}${prefecturePath(g.pref.slug)}`}>{g.pref.name}<small>{g.winners.length}品</small></a>
                      </li>
                    ) : (
                      <li key={g.pref.slug} className="is-empty"><span>{g.pref.name}<small>0品</small></span></li>
                    ),
                  )}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <EntryCta data={data} top={top} />
      <SiteFooter data={data} top={top} base={base} />
    </>
  );
}
