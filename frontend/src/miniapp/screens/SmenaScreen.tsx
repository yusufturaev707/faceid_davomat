import { useMemo } from "react";
import { api } from "../api";
import { AttendanceSummary } from "../components/AttendanceSummary";
import {
  Ban,
  BarChart,
  Camera,
  Database,
  FileDown,
  ScanFace,
  Send,
  UserCheck,
  UserMinus,
} from "../components/icons";
import { Card, ErrorState, LoadingState, Row, Screen, Section } from "../components/ui";
import { useApp } from "../context";
import { useAsync, useSendAbsentees, useSendStatsReport } from "../hooks";
import { useNavigation } from "../navigation";
import type { ReadySession, SmenaInfo, StatsScope } from "../types";
import { formatDay, sumCounts } from "../utils/format";

/** Kun+smena tanlangach — bot'dagi amallar menyusi, tepada jonli davomat. */
export function SmenaScreen({ session, smena }: { session: ReadySession; smena: SmenaInfo }) {
  const { region } = useApp();
  const nav = useNavigation();
  const scope = useMemo<StatsScope>(() => ({ kind: "smena", smena }), [smena]);
  const stats = useAsync(() => api.stats(session.id, scope, region.id), [session.id, scope, region.id]);
  const absentees = useSendAbsentees(session.id, scope);
  const report = useSendStatsReport(session.id, scope);

  const openStats = () => nav.push({ name: "stats", session, scope });

  return (
    <Screen title={smena.smena_name} subtitle={`${formatDay(smena.day)} • ${session.name}`}>
      {stats.loading && !stats.data ? (
        <Card>
          <LoadingState label="Davomat yuklanmoqda..." />
        </Card>
      ) : stats.error ? (
        <Card>
          <ErrorState message={stats.error.message} onRetry={stats.reload} />
        </Card>
      ) : (
        stats.data && (
          <AttendanceSummary
            title={`${region.name} • batafsil uchun bosing`}
            counts={sumCounts(stats.data.regions)}
            onClick={openStats}
          />
        )
      )}

      <Section
        title="Face ID"
        footer="«+ test» — talabgor shu smenada ekani tekshiriladi va davomatga qo'shish mumkin. «Baza» — test uchun yuklangan rasm, «GTSP» — pasport bo'yicha davlat bazasidagi rasm. «JShShIR + rasm» — yuz solishtirilmaydi, admin panelda alohida belgilanadi."
      >
        <Row
          icon={<ScanFace />}
          title="GTSP + test"
          subtitle="Pasport + selfi → GTSP rasmi, smena tekshiruvi, davomat"
          onClick={() => nav.push({ name: "faceid", session, smena, source: "gtsp" })}
        />
        <Row
          icon={<Database />}
          tone="success"
          title="Baza + test"
          subtitle="Faqat JShShIR + selfi → bazadagi rasm, smena tekshiruvi, davomat"
          onClick={() => nav.push({ name: "faceid", session, smena, source: "db" })}
        />
        <Row
          icon={<Camera />}
          tone="warning"
          title="JShShIR + rasm"
          subtitle="Bazadagi rasm nomzodniki emas → yuz solishtirmasdan, suratga olib davomatga qo'shish"
          onClick={() => nav.push({ name: "cert", session, smena })}
        />
        <Row
          icon={<UserCheck />}
          tone="neutral"
          title="Faqat GTSP"
          subtitle="Pasport + selfi, testga bog'lanmagan — davomatga yozilmaydi"
          onClick={() => nav.push({ name: "facecheck" })}
        />
      </Section>

      <Section title="Talabgor bilan ishlash">
        <Row
          icon={<UserMinus />}
          tone="warning"
          title="Davomatdan olib tashlash"
          subtitle="JShShIR bo'yicha, faqat shu smenada"
          onClick={() => nav.push({ name: "remove", session, smena })}
        />
        <Row
          icon={<Ban />}
          tone="destructive"
          title="Chetlatish"
          subtitle="JShShIR bo'yicha, butun test tadbirida"
          onClick={() => nav.push({ name: "cheat", session, smena })}
        />
      </Section>

      <Section
        title="Hisobotlar"
        footer="Hisobot va Excel bot orqali Telegram chatingizga keladi — u yerdan guruhga forward qilasiz."
      >
        <Row
          icon={<BarChart />}
          tone="success"
          title="Davomat statistikasi"
          subtitle="Bino kesimida"
          onClick={openStats}
        />
        <Row
          icon={<Send />}
          title="Davomatni guruhga yuborish"
          subtitle="Ayni vaqtdagi holat → Telegram xabar"
          onClick={report.send}
          loading={report.sending}
          chevron={false}
        />
        <Row
          icon={<FileDown />}
          tone="neutral"
          title="Kelmaganlar ro'yxati"
          subtitle="Excel → Telegram chat"
          onClick={absentees.send}
          loading={absentees.sending}
          chevron={false}
        />
      </Section>
    </Screen>
  );
}
