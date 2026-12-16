import { loadSitePublicData, type SitePublicData } from "@/lib/site-public";
import { PRIZE_NAME, editionRange, prefectureOf, prefecturePath, winnerPath } from "@/lib/site-public-shared";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-host";
import { siteBase } from "@/lib/site-links";
import { defaultOgImage, pageMeta } from "@/lib/site-meta";
import { SiteFooter, SiteHeader } from "../_components/site-chrome";
import { EntryCta } from "../_components/entry-cta";
import { JsonLd, breadcrumbLd } from "../_components/json-ld";

export const dynamic = "force-dynamic";

const NAME = "日本全国！ご当地冷凍食品大賞";
const JST = "Asia/Tokyo";

/** 2026.08.01 の形 */
function fmt(d: Date | null | undefined): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("ja-JP", { timeZone: JST, year: "numeric", month: "2-digit", day: "2-digit" }).format(d).replace(/\//g, ".");
}

/** 2026-08-01 → 2026.08.01 */
function fmtDate(value: string): string {
  return value.replace(/-/g, ".");
}

/** 30000 → 3、25000 → 2.5（万円表示） */
function man(amount: number): string {
  return String(Math.round(amount / 1000) / 10);
}

const PRIZE_ORDER = ["gp", "top", "gold", "silver", "bronze"] as const;

/**
 * このページに出す事実。すべて管理画面のデータ（年度・開催概要・パートナー・受賞商品）と、
 * トップページにすでに載せている文から組み立てる（ここで新しい主張を書き足さない）
 */
function facts(data: SitePublicData) {
  const { partners, years, winners, current, overview, stats } = data;
  const byKind = (kind: string) => partners.filter((p) => p.kind === kind).map((p) => p.name);
  const host = byKind("主催")[0] || "一般社団法人未来の食卓";
  const organizers = ["主催", "後援", "協力", "協賛"]
    .map((kind) => ({ kind, names: byKind(kind) }))
    .filter((g) => g.names.length > 0);

  // 開催回ごとの受賞商品（古い回から）
  const editions = years
    .slice()
    .sort((a, b) => a.year - b.year)
    .map((y) => {
      const list = winners.filter((w) => w.year === y.year);
      const gp = list.find((w) => w.prize === "gp") ?? null;
      const counts = PRIZE_ORDER.map((k) => ({ key: k, label: PRIZE_NAME[k], n: list.filter((w) => w.prize === k).length })).filter(
        (c) => c.n > 0,
      );
      return { year: y.year, edition: y.edition, range: editionRange(y.year), count: list.length, gp, counts };
    });
  const first = editions[0] ?? null;

  const entryPeriod = current?.entryStart && current?.entryEnd ? `${fmt(current.entryStart)}〜${fmt(current.entryEnd)}` : "";
  const fees = overview.fees.filter((f) => f.label && f.amount != null && f.from && f.to);
  const prefCount = new Set(winners.map((w) => prefectureOf(w.prefecture)?.slug).filter(Boolean)).size;

  return { host, organizers, editions, first, entryPeriod, fees, prefCount, current, overview, stats, winners };
}

type Faq = { q: string; a: string; link?: { href: string; label: string } };

/** よくある質問。答えの文はそのまま構造化データ（FAQPage）にも入れるので、画面の文と同じものを1か所で作る */
function faqs(data: SitePublicData, base: string): Faq[] {
  const f = facts(data);
  const list: Faq[] = [];

  list.push({
    q: `${NAME}とは何ですか？`,
    a:
      `全国から集まったご当地冷凍食品を、審査員が一品一品試食して評価するアワードです。` +
      `銅賞・銀賞・金賞・最高金賞を選出し、最高金賞の中からグランプリを決定します。主催は${f.host}です。`,
  });

  list.push({
    q: "どのように審査されますか？",
    a:
      "エントリーされた商品は、まず書類審査（無料）を行い、通過した商品を審査員が実際に試食して評価します。" +
      "最終審査会で、最高金賞の中からグランプリを決定します。大企業でも個人企業でも、規模に関係なく一品一品公平に評価します。",
  });

  const gps = f.editions.filter((e) => e.gp).slice().reverse();
  if (gps.length) {
    list.push({
      q: "これまでのグランプリはどの商品ですか？",
      a:
        gps
          .map((e) => {
            const who = [e.gp!.company, e.gp!.prefecture].filter(Boolean).join("・");
            return `第${e.edition}回（${e.range}）は「${e.gp!.name}」${who ? `（${who}）` : ""}`;
          })
          .join("、") + "です。",
    });
  }

  if (f.winners.length) {
    list.push({
      q: "受賞商品はどこで見られますか？",
      a:
        `このサイトで、これまでの受賞商品${f.winners.length}品を開催回ごと・都道府県ごとに公開しています。` +
        "各商品のページには、ご当地のこだわりと、メーカーの公式サイトへのリンク（ある場合）を載せています。",
      link: { href: `${base}/prefectures`, label: "都道府県から探す" },
    });
  }

  if (f.overview.target || f.overview.eligibility) {
    list.push({
      q: "どんな商品がエントリーできますか？",
      a: [f.overview.target && `対象商品は「${f.overview.target}」です。`, f.overview.eligibility && `応募資格：${f.overview.eligibility}`]
        .filter(Boolean)
        .join(""),
    });
  }

  list.push({
    q: "エントリー費はかかりますか？",
    a:
      "書類選考は無料です。書類審査を通過して試食審査に進む商品にのみ、エントリー時期に応じたエントリー費がかかります。" +
      (f.fees.length
        ? `第${f.current?.edition ?? ""}回のエントリー費（税抜）は、` +
          f.fees.map((x) => `${x.label} ${man(x.amount as number)}万円（${fmtDate(x.from)}〜${fmtDate(x.to)}）`).join("、") +
          "です。"
        : ""),
  });

  if (f.current && f.entryPeriod) {
    // 締切を過ぎたら「登録してください」と言わず、受付を終えたことを書く（フォームへのリンクも出さない）
    const closed = !!f.current.entryEnd && f.current.entryEnd < new Date();
    const period = `第${f.current.edition}回（${editionRange(f.current.year)}）の募集期間は${f.entryPeriod}`;
    list.push({
      q: "エントリーの方法と募集期間を教えてください。",
      a: closed
        ? `エントリーフォームから、商品情報・写真・こだわりを登録します。${period}で、受付は終了しました。`
        : `エントリーフォームから、商品情報・写真・こだわりを登録してください。${period}です。`,
      ...(closed ? {} : { link: { href: "/entry", label: "エントリーフォーム" } }),
    });
  }

  list.push({
    q: "受賞するとどうなりますか？",
    a:
      "受賞商品はスーパーマーケット・トレードショーでの展示や、テレビ・新聞などのメディア露出を通じて、全国のバイヤーと消費者に届きます。" +
      (f.overview.perks ? `受賞特典：${f.overview.perks}` : ""),
  });

  if (f.overview.announceText) {
    list.push({
      q: "受賞発表はいつですか？",
      a: `第${f.current?.edition ?? ""}回の受賞発表は「${f.overview.announceText}」です。受賞商品は本サイトとプレスリリースで発表します。`,
    });
  }

  return list;
}

export async function generateMetadata() {
  return pageMeta({
    title: "ご当地冷凍食品大賞とは・よくある質問",
    description: `${NAME}は、全国から集まったご当地冷凍食品を審査員が一品一品試食して評価するアワードです。主催・審査の流れ・賞の種類・歴代グランプリ・よくある質問をまとめています。`,
    path: "/about",
    image: await defaultOgImage(),
  });
}

/** 大賞の説明とよくある質問。検索や AI が「ご当地冷凍食品大賞とは」に答えるときの元になる、文章で書いた1ページ */
export default async function AboutPage() {
  const base = await siteBase();
  const top = base || "/";
  const data = await loadSitePublicData();
  const f = facts(data);
  const qa = faqs(data, base);
  const { judges } = data;

  return (
    <>
      <JsonLd
        data={[
          breadcrumbLd(
            [
              { name: "トップ", path: "/" },
              { name: "ご当地冷凍食品大賞とは", path: "/about" },
            ],
            PUBLIC_SITE_ORIGIN,
          ),
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: qa.map((x) => ({
              "@type": "Question",
              name: x.q,
              acceptedAnswer: { "@type": "Answer", text: x.a },
            })),
          },
        ]}
      />
      <SiteHeader top={top} />
      <div className="yp yp-page">
        <div className="wrap">
          <nav className="wp-crumb" aria-label="現在地">
            <a href={top}>トップ</a><span>›</span>
            <span>ご当地冷凍食品大賞とは</span>
          </nav>
        </div>
        <div className="wrap yp-head">
          <p className="eyebrow">About</p>
          <h1 className="h2">{NAME}とは</h1>
          <p className="lead">
            全国から集まったご当地冷凍食品を、審査員が一品一品試食して評価するアワードです。銅賞・銀賞・金賞・最高金賞を選出し、最高金賞の中からグランプリを決定します。
          </p>
        </div>

        <div className="wrap ab-body">
          <section className="ab-sec">
            <h2>ご当地の味を、冷凍で未来の食卓へ。</h2>
            <p>地域で長く愛されてきた味は、冷凍という技術によって全国どこへでも届けられる時代になりました。{NAME}は、そんなご当地冷凍食品を発掘し、優れた商品に光をあてるためのアワードです。</p>
            <p>大企業でも個人企業でも、規模に関係なく、エントリーされた商品を一品一品公平に試食して評価します。受賞商品はスーパーマーケット・トレードショーでの展示や、テレビ・新聞などのメディア露出を通じて、全国のバイヤーと消費者に届きます。</p>
          </section>

          <section className="ab-sec">
            <h2>基本情報</h2>
            <dl className="spec">
              <div><dt>名称</dt><dd><b>{NAME}</b></dd></div>
              {f.organizers.map((g) => (
                <div key={g.kind}><dt>{g.kind}</dt><dd>{g.names.join("／")}</dd></div>
              ))}
              {f.first && (
                <div>
                  <dt>開催</dt>
                  <dd>
                    第1回（{editionRange(f.first.year)}）から開催
                    {f.current && f.entryPeriod && (
                      <small>第{f.current.edition}回（{editionRange(f.current.year)}）の募集期間：{f.entryPeriod}</small>
                    )}
                  </dd>
                </div>
              )}
              {f.overview.target && <div><dt>対象商品</dt><dd>{f.overview.target}</dd></div>}
              <div>
                <dt>審査の流れ</dt>
                <dd>書類審査（無料）→ 審査員による試食審査 → 最終審査会でグランプリ決定</dd>
              </div>
              <div>
                <dt>賞</dt>
                <dd>
                  銅賞・銀賞・金賞・最高金賞を選出し、最高金賞の中からグランプリを決定
                  <small>審査員特別賞などの特別賞は、いずれかの賞を獲得した商品の中から選ばれます</small>
                </dd>
              </div>
              {(f.stats.entries > 0 || f.winners.length > 0) && (
                <div>
                  <dt>これまでの実績</dt>
                  <dd>
                    {[
                      f.stats.entries > 0 && `エントリー累計 ${f.stats.entries}品`,
                      f.stats.prefectures > 0 && `参加都道府県 ${f.stats.prefectures}`,
                      f.winners.length > 0 && `受賞商品 ${f.winners.length}品（${f.prefCount}都道府県）`,
                    ]
                      .filter(Boolean)
                      .join("・")}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {f.editions.length > 0 && (
            <section className="ab-sec">
              <h2>歴代のグランプリと受賞商品</h2>
              <ol className="ab-editions">
                {f.editions
                  .slice()
                  .reverse()
                  .map((e) => {
                    const pref = e.gp ? prefectureOf(e.gp.prefecture) : null;
                    return (
                      <li key={e.year}>
                        <h3>
                          <a href={`${base}/winners/${e.year}`}>第{e.edition}回（{e.range}）</a>
                        </h3>
                        {e.gp && (
                          <p>
                            グランプリ：<a href={`${base}${winnerPath(e.gp)}`}>{e.gp.name}</a>
                            {(e.gp.company || e.gp.prefecture) && (
                              <>
                                （{e.gp.company}
                                {e.gp.company && e.gp.prefecture && "・"}
                                {pref ? <a href={`${base}${prefecturePath(pref.slug)}`}>{e.gp.prefecture}</a> : e.gp.prefecture}）
                              </>
                            )}
                          </p>
                        )}
                        <p className="ab-counts">
                          受賞{e.count}品（{e.counts.map((c) => `${c.label}${c.n}品`).join("・")}）
                        </p>
                      </li>
                    );
                  })}
              </ol>
            </section>
          )}

          {judges.length > 0 && data.current && (
            <section className="ab-sec">
              <h2>第{data.current.edition}回の審査員</h2>
              <ul className="ab-judges">
                {judges.map((j) => (
                  <li key={j.id}>
                    <b>{j.name}</b>
                    {j.role && <span>（{j.role}）</span>}
                    {j.title && <small>{j.title}</small>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="ab-sec" id="faq">
            <h2>よくある質問</h2>
            <div className="ab-faq">
              {qa.map((x) => (
                <div className="ab-qa" key={x.q}>
                  <h3>{x.q}</h3>
                  <p>{x.a}</p>
                  {x.link && (
                    <p className="ab-link"><a className="link-more" href={x.link.href}>{x.link.label}</a></p>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
      <EntryCta data={data} top={top} />
      <SiteFooter data={data} top={top} base={base} />
    </>
  );
}
