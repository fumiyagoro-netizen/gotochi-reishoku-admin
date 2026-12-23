"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DeleteEntryButton } from "./delete-entry-button";
import { PdfDownloadButton } from "./pdf-download-button";
import { PrizeSelector } from "./prize-selector";
import { SpecialAwardEditor, type SpecialAward } from "./special-award-editor";
import { ReviewStatusSelector, ReviewBadge } from "./review-status-selector";
import { ItemArrivalSelector, ItemArrivalBadge } from "./item-arrival-selector";
import { EntryComments, type EntryCommentData } from "./entry-comments";
import { EntryScore } from "./entry-score";
import type { EntryScoreData } from "@/lib/entry-score-shared";
import { useRole } from "@/lib/role-context";
import { isPrizeLevel } from "@/lib/prize-shared";
import type { EntryPhoto } from "@/lib/entry-photos-shared";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, GrandPrixBadge, InvoiceStatusBadge, PrizeBadge } from "@/components/ui/badge";
import type { InvoiceStatus } from "@/lib/invoice-status-shared";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/field-controls";
import { KeyValue, KeyValueList } from "@/components/ui/key-value";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { ChevronLeft, ChevronRight, Pencil, Trophy } from "@/components/ui/icons";
import { EntryPhotos } from "./entry-photos";
import { InvoiceMarkButton } from "./invoice-mark-button";


interface EntryData {
  id: number;
  answerNo: string;
  answeredAt: string;
  companyName: string;
  department: string;
  contactLastName: string;
  contactFirstName: string;
  email: string;
  phone: string;
  prefecture: string;
  productName: string;
  productCategory: string;
  price: string;
  purchaseLocation: string;
  referenceUrl: string;
  tradeShowExhibition: string;
  retailPartnership: string;
  localAppeal: string;
  tasteAppeal: string;
  packageAppeal: string;
  cookingMethod: string;
  otherAppeal: string;
  bacteriaInspection: string;
  expirationInspection: string;
  manufacturingLicense: string;
  entryProductLicense: string;
  hygieneManager: string;
  referralSource: string;
  remarks: string;
  prizeLevel: string;
  reviewStatus: string;
  itemArrivalStatus: string;
  images: EntryPhoto[];
}

export function EntryDetail({
  entry: initialEntry,
  comments,
  currentUserId,
  score,
  grandPrix = false,
  specialAwards = [],
  invoice,
  nav,
}: {
  entry: EntryData;
  comments: EntryCommentData[];
  currentUserId?: number;
  /** 採点表（未採点なら null）。src/lib/entry-score-shared.ts */
  score: EntryScoreData | null;
  /** グランプリ（称号）が付いているか */
  grandPrix?: boolean;
  /** 審査員特別賞（賞とのダブル受賞）。note は賞の名前 */
  specialAwards?: SpecialAward[];
  /** 請求状況。canSeeInvoiceStatus の人にだけサーバーが渡す（src/app/entries/[id]/page.tsx） */
  invoice?: { status: InvoiceStatus | null; latestId: number | null; manual: boolean };
  /** 前へ／次へと戻り先。開いた一覧と同じ並び順（src/lib/entry-nav.ts、src/app/entries/[id]/page.tsx） */
  nav: {
    prevHref: string | null;
    nextHref: string | null;
    /** 一覧の中で何番目か。審査状況などを変えて一覧の条件から外れたら null */
    position: number | null;
    total: number;
    back: { href: string; label: string };
  };
}) {
  const [entry, setEntry] = useState(initialEntry);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialEntry);
  const [saving, setSaving] = useState(false);
  const router = useRouter();
  const { permissions } = useRole();

  const mainImage = entry.images.find((img) => img.imageType === "main");

  function startEdit() {
    setDraft({ ...entry });
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
  }

  async function saveEdit() {
    setSaving(true);
    try {
      // The edit form never touches prizeLevel / reviewStatus /
      // itemArrivalStatus — each has its own selector — but draft is a copy of
      // the whole entry, so sending it wholesale included them anyway. The API
      // rejects a body containing reviewStatus or prizeLevel unless the caller
      // has canSetPrize, which editors do not, so saving any ordinary edit
      // failed for them with 「審査状況設定の権限がありません」. Send only what
      // the form can actually change.
      const { prizeLevel: _p, reviewStatus: _r, itemArrivalStatus: _a, images: _i, ...editable } = draft;
      const res = await fetch(`/api/entries/${entry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editable),
      });
      const data = await res.json();
      if (data.success) {
        // 編集中に写真を変えていても、写真は画面の今の状態を残す（draft は編集を始めた時点の写し）
        setEntry((prev) => ({ ...draft, images: prev.images }));
        setEditing(false);
        router.refresh();
      } else {
        alert(data.message || "保存に失敗しました");
      }
    } catch {
      alert("保存に失敗しました");
    } finally {
      setSaving(false);
    }
  }

  function updateField(field: keyof EntryData, value: string) {
    setDraft((prev) => ({ ...prev, [field]: value }));
  }

  return (
    <PageContainer width="detail">
      {/* 編集中は保存・キャンセルを下の StickyActionBar に出すので actions は空にする */}
      <PageHeader
        title="エントリー詳細"
        backHref={nav.back.href}
        backLabel={nav.back.label}
        actions={
          editing ? undefined : (
            <>
              {permissions.canEditEntry && (
                <Button variant="secondary" icon={<Pencil />} onClick={startEdit}>
                  編集
                </Button>
              )}
              {permissions.canDownload && (
                <PdfDownloadButton entryId={entry.id} />
              )}
              {permissions.canDelete && (
                <DeleteEntryButton entryId={entry.id} />
              )}
            </>
          )
        }
      />

      {/* もとは html2canvas の撮影範囲だった箱。PDF はサーバー側で組むようになったので
          撮影のための存在理由は無くなったが、詳細を白い紙のように見せる枠として残す
          （外すと余白と背景が変わるため）。負マージンは PageContainer の左右余白と
          PageHeader の mb-6 を打ち消して、横幅 1024px の見え方を保つためのもの。スマホでは余白ごと詰める */}
      <div id="entry-detail" className="-mx-4 -mt-6 bg-surface p-4 md:-mx-8 md:p-8">
        {/* PrizeSelector のポップオーバーがはみ出すので、このカードには clip を付けない */}
        <Card className="mb-6">
          <div className="flex items-start gap-4">
            {mainImage && (
              <img
                src={`/api/images/${mainImage.id}`}
                alt={entry.productName}
                className="size-16 shrink-0 rounded-md border border-line object-cover bg-surface-muted"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                {/* basis-48: 幅が足りないとき（スマホ）は見出しを縦に潰さず、右のバッジを下の行へ回す */}
                <div className="min-w-0 flex-1 basis-48">
                  <h2 className="text-lg font-semibold text-ink">
                    {editing ? (
                      <Input
                        size="sm"
                        value={draft.productName}
                        onChange={(e) => updateField("productName", e.target.value)}
                        className="font-normal"
                      />
                    ) : (
                      entry.productName
                    )}
                  </h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    {editing ? (
                      <Input
                        size="sm"
                        value={draft.companyName}
                        onChange={(e) => updateField("companyName", e.target.value)}
                      />
                    ) : (
                      entry.companyName
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Badge tone="info">{entry.productCategory || "未分類"}</Badge>
                  <Badge tone="neutral">回答番号: {entry.answerNo}</Badge>
                </div>
              </div>
              {/* 受賞／審査（＋請求）／到着を横 1 行に。中身が null の枠は empty:hidden で gap に数えない */}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <div className="empty:hidden">
                  {permissions.canSetPrize ? (
                    <PrizeSelector entryId={entry.id} currentPrize={entry.prizeLevel} grandPrix={grandPrix} />
                  ) : entry.prizeLevel ? (
                    // 既知の賞は賞色バッジ。未知の値でも旧表示と同じく落とさず文字列で見せる
                    isPrizeLevel(entry.prizeLevel) ? (
                      <span className="inline-flex items-center gap-1.5">
                        <PrizeBadge prizeLevel={entry.prizeLevel} />
                        {grandPrix && <GrandPrixBadge />}
                      </span>
                    ) : (
                      <Badge tone="neutral" icon={<Trophy />}>
                        {entry.prizeLevel}
                      </Badge>
                    )
                  ) : null}
                </div>
                <div className="empty:hidden">
                  <SpecialAwardEditor
                    // 受賞を変えた・取り消した（審査員特別賞も外れる）あとの読み直しで、中身を入れ替える。
                    // entry は編集用に手元で持っているので、受賞の有無はサーバーから来た initialEntry で見る
                    key={`${initialEntry.prizeLevel}:${specialAwards.map((a) => a.id).join(",")}`}
                    entryId={entry.id}
                    hasPrize={!!initialEntry.prizeLevel}
                    initial={specialAwards}
                    canEdit={permissions.canSetPrize}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 empty:hidden">
                  {permissions.canSetPrize ? (
                    <ReviewStatusSelector entryId={entry.id} currentStatus={entry.reviewStatus} />
                  ) : entry.reviewStatus ? (
                    <ReviewBadge status={entry.reviewStatus} />
                  ) : null}
                  {/* 請求は1次審査を通った商品だけなので、請求状況は審査状況の隣に置く（対象外は null） */}
                  {permissions.canSeeInvoiceStatus && invoice?.status && (
                    <div className="flex items-center gap-2">
                      <InvoiceStatusBadge status={invoice.status} />
                      {/* 請求書が複数あるときは発行日がいちばん新しいもの */}
                      {permissions.canManageInvoices && invoice.latestId !== null && (
                        <Link
                          href={`/invoices/${invoice.latestId}/edit`}
                          className="rounded-md text-caption text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                        >
                          請求書を開く
                        </Link>
                      )}
                      {/* 複数商品をまとめて1商品の請求書で請求した残りの商品は、手動で請求済みにする */}
                      {(invoice.status === "none" || invoice.manual) && (
                        <InvoiceMarkButton entryId={entry.id} marked={invoice.manual} />
                      )}
                    </div>
                  )}
                </div>
                <div className="empty:hidden">
                  {permissions.canSetItemArrival ? (
                    <ItemArrivalSelector entryId={entry.id} currentStatus={entry.itemArrivalStatus} />
                  ) : entry.itemArrivalStatus ? (
                    <ItemArrivalBadge status={entry.itemArrivalStatus} />
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* 審査コメント・採点は画面を印刷したときにも載せない（PDF・Excel のダウンロードにも入らない） */}
        <div className="mb-6 print:hidden">
          <EntryComments entryId={entry.id} comments={comments} currentUserId={currentUserId} />
        </div>

        <div className="mb-6 print:hidden">
          <EntryScore entryId={entry.id} score={score} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Section title="企業・担当者情報">
            <KeyValueList>
              <EditableRow label="企業名" field="companyName" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="部署・役職" field="department" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              {permissions.canSeePrivateInfo ? (
                <>
                  <EditableRow label="担当者（姓）" field="contactLastName" editing={editing} draft={draft} entry={entry} onChange={updateField} />
                  <EditableRow label="担当者（名）" field="contactFirstName" editing={editing} draft={draft} entry={entry} onChange={updateField} />
                  <EditableRow label="メール" field="email" editing={editing} draft={draft} entry={entry} onChange={updateField} isEmail={!editing} />
                  <EditableRow label="電話番号" field="phone" editing={editing} draft={draft} entry={entry} onChange={updateField} />
                </>
              ) : (
                <>
                  <MaskedRow label="担当者（姓）" value={entry.contactLastName} />
                  <MaskedRow label="担当者（名）" value={entry.contactFirstName} />
                  <MaskedRow label="メール" value={entry.email} />
                  <MaskedRow label="電話番号" value={entry.phone} />
                </>
              )}
              <InfoRow label="回答日時" value={entry.answeredAt} />
            </KeyValueList>
          </Section>

          <Section title="商品情報">
            <KeyValueList>
              <EditableRow label="ご当地（都道府県）" field="prefecture" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="商品名" field="productName" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="カテゴリ" field="productCategory" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="販売価格" field="price" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="購入可能場所" field="purchaseLocation" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="参考URL" field="referenceUrl" editing={editing} draft={draft} entry={entry} onChange={updateField} isUrl={!editing} />
              <EditableRow label="トレードショー出展" field="tradeShowExhibition" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="小売業者販売希望" field="retailPartnership" editing={editing} draft={draft} entry={entry} onChange={updateField} />
            </KeyValueList>
          </Section>

          <Section title="こだわりポイント">
            <div className="space-y-4">
              <EditableTextBlock label="ご当地のこだわり" field="localAppeal" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableTextBlock label="おいしさのこだわり" field="tasteAppeal" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableTextBlock label="パッケージのこだわり" field="packageAppeal" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableTextBlock label="調理方法・おすすめの食べ方" field="cookingMethod" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableTextBlock label="その他アピール" field="otherAppeal" editing={editing} draft={draft} entry={entry} onChange={updateField} />
            </div>
          </Section>

          <Section title="許認可・衛生情報">
            <KeyValueList>
              <EditableRow label="食品細菌検査" field="bacteriaInspection" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="賞味期限検査証" field="expirationInspection" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="営業許可証（製造販売）" field="manufacturingLicense" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="営業許可証（エントリー商品）" field="entryProductLicense" editing={editing} draft={draft} entry={entry} onChange={updateField} />
              <EditableRow label="食品衛生責任者" field="hygieneManager" editing={editing} draft={draft} entry={entry} onChange={updateField} />
            </KeyValueList>
          </Section>
        </div>

        {(entry.images.length > 0 || permissions.canEditEntry) && (
          <div className="mt-6">
            <Section title="商品写真">
              <EntryPhotos
                entryId={entry.id}
                images={entry.images}
                onChange={(images) => setEntry((prev) => ({ ...prev, images }))}
                canEdit={permissions.canEditEntry}
                canDownload={permissions.canDownload}
              />
            </Section>
          </div>
        )}

        {/* 2026年8月に追加した設問。それ以前のエントリーは空なので、備考と同じく
            値があるときか編集中だけ出す。フォームでは選択式だが、保存時に
            「その他: 自由入力」へ畳んだ 1 本の文字列なので、ここは他の選択式項目
            （食品細菌検査など）と揃えて自由入力の EditableRow で直す。 */}
        {(entry.referralSource || editing) && (
          <div className="mt-6">
            <Section title="大賞を知ったきっかけ">
              <KeyValueList>
                <EditableRow label="どこで知ったか" field="referralSource"
                  editing={editing} draft={draft} entry={entry} onChange={updateField} />
              </KeyValueList>
            </Section>
          </div>
        )}

        {(entry.remarks || editing) && (
          <div className="mt-6">
            <Section title="備考・メッセージ">
              {editing ? (
                <Textarea
                  value={draft.remarks}
                  onChange={(e) => updateField("remarks", e.target.value)}
                  rows={3}
                />
              ) : (
                <p className="text-sm text-ink whitespace-pre-wrap">
                  {entry.remarks}
                </p>
              )}
            </Section>
          </div>
        )}
      </div>

      {/* 前へ／次へ。下に固定して、スクロールしたままでも次の商品へ進めるようにする。
          編集中は出さない（保存していない編集を残したまま別の商品へ移らないように） */}
      {!editing && (nav.prevHref || nav.nextHref) && (
        <StickyActionBar
          start={
            nav.position ? (
              <span className="text-caption tabular-nums text-ink-muted">
                {nav.position} / {nav.total}件
              </span>
            ) : (
              <span className="text-caption text-ink-subtle">一覧の条件から外れた商品です</span>
            )
          }
        >
          {nav.prevHref ? (
            <ButtonLink href={nav.prevHref} icon={<ChevronLeft />}>
              前へ
            </ButtonLink>
          ) : (
            <Button icon={<ChevronLeft />} disabled>
              前へ
            </Button>
          )}
          {nav.nextHref ? (
            <ButtonLink href={nav.nextHref} variant="primary" iconRight={<ChevronRight />}>
              次へ
            </ButtonLink>
          ) : (
            <Button variant="primary" iconRight={<ChevronRight />} disabled>
              次へ
            </Button>
          )}
        </StickyActionBar>
      )}

      {/* 編集中の保存・キャンセル。#entry-detail の外に置いて PDF に写さない */}
      {editing && (
        <StickyActionBar>
          <Button variant="secondary" onClick={cancelEdit}>
            キャンセル
          </Button>
          <Button variant="primary" onClick={saveEdit} disabled={saving} loading={saving}>
            {saving ? "保存中..." : "保存"}
          </Button>
        </StickyActionBar>
      )}
    </PageContainer>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card padding="none" as="section">
      {/* 商品名 h2 の下位になるので見出しは h3 */}
      <CardHeader as="h3" title={title} />
      <div className="p-5">{children}</div>
    </Card>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <KeyValue label={label}>
      <span className="whitespace-pre-wrap">{value}</span>
    </KeyValue>
  );
}

// `value` is expected to already be masked server-side (see
// src/lib/entry-privacy.ts maskEntryPrivateFields) for roles without
// canSeePrivateInfo — this component must never receive the plaintext
// applicant contact info, so it must not re-derive a mask from it either.
function MaskedRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <KeyValue label={label} masked>
      {value}
    </KeyValue>
  );
}

function EditableRow({
  label,
  field,
  editing,
  draft,
  entry,
  onChange,
  isEmail,
  isUrl,
}: {
  label: string;
  field: keyof EntryData;
  editing: boolean;
  draft: EntryData;
  entry: EntryData;
  onChange: (field: keyof EntryData, value: string) => void;
  isEmail?: boolean;
  isUrl?: boolean;
}) {
  const value = String(entry[field] || "");
  const draftValue = String(draft[field] || "");

  if (!editing && !value) return null;

  // 非編集時だけリンクにする（mailto は同タブ、URL は別タブ — KeyValue 側で使い分け）
  const link = editing
    ? undefined
    : isEmail
      ? `mailto:${value}`
      : isUrl && value
        ? value
        : undefined;

  return (
    // 編集中は h-8 の入力欄が行の高さになるので、ラベルを上端ではなく行の中央に置く
    <KeyValue label={label} editing={editing} link={link} align={editing ? "center" : "start"}>
      {editing ? (
        <Input
          size="sm"
          value={draftValue}
          onChange={(e) => onChange(field, e.target.value)}
        />
      ) : (
        <span className="whitespace-pre-wrap">{value}</span>
      )}
    </KeyValue>
  );
}

function EditableTextBlock({
  label,
  field,
  editing,
  draft,
  entry,
  onChange,
}: {
  label: string;
  field: keyof EntryData;
  editing: boolean;
  draft: EntryData;
  entry: EntryData;
  onChange: (field: keyof EntryData, value: string) => void;
}) {
  const value = String(entry[field] || "");
  const draftValue = String(draft[field] || "");

  if (!editing && !value) return null;

  return (
    <div>
      <p className="text-caption text-ink-subtle mb-1">{label}</p>
      {editing ? (
        <Textarea
          value={draftValue}
          onChange={(e) => onChange(field, e.target.value)}
          rows={4}
        />
      ) : (
        <p className="text-sm text-ink whitespace-pre-wrap">{value}</p>
      )}
    </div>
  );
}
