#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
مولّد بيانات تطبيق «منارة» — يبني data/manara_v1.1.json من الملفات المجمّدة فقط.
المصادر (قراءة فقط، لا تعديل):
  - منارة_الملف_النظيف_النهائي.csv        (1000 صف: 958 أساسي + 42 مكرر معلَّم)
  - مؤشر_القيمة_المعرفية_v1.1_958.csv    (درجات المؤشر المحسوبة مسبقًا — تُنقل كما هي)
  - الكنوز_المخفية_v1.1.csv              (الكنوز الـ15)
  - سجل_رادار_الاندثار.csv               (قائمة مراقبة الرادار + المهددون)
  - رادار_الاندثار_الفحص_الشهري.md       (جدول «بدائل معروفة عبر المجالات»)
الاستخدام:
  python3 scripts/build_data.py [--phase0 DIR] [--out FILE]
تحديث البيانات = تشغيل هذا السكربت على ملف نظيف جديد، لا تعديل يدوي في الـJSON.
"""
import argparse
import csv
import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
DEFAULT_PHASE0 = Path.home() / "workspace" / "manara" / "phase0"
DEFAULT_RADAR_DIR = Path.home() / "workspace" / "manara"


def num(s):
    """حوّل خلية رقمية لنص/عدد: '' -> None، '60000.0' -> 60000، '32.0' -> 32."""
    if s is None:
        return None
    s = str(s).strip()
    if s == "":
        return None
    try:
        v = float(s)
    except ValueError:
        return None
    return int(v) if v == int(v) else v


def fnum(s):
    if s is None:
        return None
    s = str(s).strip()
    if s == "":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def yt_parts(link):
    """استخرج المقبض أو معرّف القناة من رابط يوتيوب الموحد."""
    if not link:
        return None, None
    link = link.strip()
    m = re.search(r"/@([^/?#]+)", link)
    if m:
        return m.group(1), None
    m = re.search(r"/channel/([^/?#]+)", link)
    if m:
        return None, m.group(1)
    return None, None


def norm_stage(raw):
    """وحّد قيم عمود المرحلة (التعليم المدرسي فقط)."""
    s = (raw or "").strip()
    if not s:
        return "عام/غير محدد"
    if "ثانوي" in s:
        return "ثانوي"
    if "ابتدائي" in s or "تأسيس" in s:
        return "ابتدائي/تأسيس"
    if "إعدادي" in s or "متوسط" in s:
        return "إعدادي/متوسط"
    if "جامعي" in s:
        return "جامعي"
    return "عام/غير محدد"


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--phase0", default=str(DEFAULT_PHASE0))
    ap.add_argument("--radar-dir", default=str(DEFAULT_RADAR_DIR))
    ap.add_argument("--out", default=str(HERE / "data" / "manara_v1.1.json"))
    args = ap.parse_args()

    phase0 = Path(args.phase0)
    radar_dir = Path(args.radar_dir)
    clean_path = phase0 / "منارة_الملف_النظيف_النهائي.csv"
    index_path = phase0 / "مؤشر_القيمة_المعرفية_v1.1_958.csv"
    treasures_path = phase0 / "الكنوز_المخفية_v1.1.csv"
    radar_log_path = radar_dir / "سجل_رادار_الاندثار.csv"
    radar_md_path = radar_dir / "رادار_الاندثار_الفحص_الشهري.md"

    clean = read_csv(clean_path)
    index = read_csv(index_path)
    treasures = read_csv(treasures_path)
    radar_log = read_csv(radar_log_path)
    radar_md = radar_md_path.read_text(encoding="utf-8")

    print(f"الملف النظيف: {len(clean)} صفًا")
    primary = [r for r in clean if (r["أساسي/مكرر"] or "").strip() == "أساسي"]
    print(f"أساسي: {len(primary)}")
    assert len(primary) == 958, f"عدد الأساسي {len(primary)} ≠ 958 — توقف"
    assert len(index) == 958, f"صفوف المؤشر {len(index)} ≠ 958 — توقف"

    idx_by_m = {int(r["م"]): r for r in index}
    missing = [int(r["م"]) for r in primary if int(r["م"]) not in idx_by_m]
    assert not missing, f"صفوف أساسية بلا درجة مؤشر: {missing}"

    # تحقق: المتابعون في الملف النظيف = المتابعون في جدول المؤشر
    mismatch = []
    for r in primary:
        m = int(r["م"])
        a, b = num(r["عدد المتابعين (رقم)"]), num(idx_by_m[m]["عدد المتابعين (رقم)"])
        if a != b:
            mismatch.append((m, a, b))
    print(f"فروق متابعين (نظيف مقابل مؤشر): {len(mismatch)} {mismatch[:5]}")
    assert not mismatch, "فروق متابعين — توقف"

    platform_flags = ["منصة Instagram", "منصة Facebook", "منصة TikTok",
                      "منصة X / Twitter", "منصات أخرى"]
    stale_count = 0
    no_date_count = 0
    channels = []
    for r in primary:
        m = int(r["م"])
        ix = idx_by_m[m]
        plat_count = sum(1 for c in platform_flags if (r[c] or "").strip() == "نعم")
        if plat_count != int(ix["عدد المنصات (من 5)"]):
            print(f"تحذير م{m}: عدد منصات الملف {plat_count} ≠ المؤشر {ix['عدد المنصات (من 5)']}")
        obs = (r["تاريخ رصد عدد المتابعين (موحد)"] or "").strip() or None
        stale = (ix["رصد قديم"] or "").strip() == "نعم"
        stale_count += 1 if stale else 0
        no_date_count += 1 if obs is None else 0
        len_avg = fnum(ix["متوسط طول الفيديو (دقائق)"])
        if len_avg is None:
            lo, hi = fnum(r["طول الفيديو (دقائق) — الأدنى"]), fnum(r["طول الفيديو (دقائق) — الأقصى"])
            if lo is not None and hi is not None:
                len_avg = (lo + hi) / 2
        handle, ch_id = yt_parts(r["رابط YouTube (موحد)"])
        channels.append({
            "m": m,
            "name": (r["اسم القناة الرسمي"] or "").strip(),
            "handle": (r["اسم المستخدم"] or "").strip(),
            "field": (r["المجال الموحد"] or "").strip(),
            "fieldSecondary": (r["مجال ثانوي (من صيغة الحصر الأصلية)"] or "").strip(),
            "specialty": (r["التخصص"] or "").strip(),
            "sub": (r["التخصص الفرعي"] or "").strip(),
            "desc": (r["وصف المحتوى"] or "").strip(),
            "audience": (r["الفئة المستهدفة"] or "").strip(),
            "type": (r["نوع المحتوى"] or "").strip(),
            "followers": num(r["عدد المتابعين (رقم)"]),
            "obsDate": obs,
            "posts": num(r["عدد المنشورات (رقم)"]),
            "lenAvg": len_avg,
            "lenMin": fnum(r["طول الفيديو (دقائق) — الأدنى"]),
            "lenMax": fnum(r["طول الفيديو (دقائق) — الأقصى"]),
            "platforms": plat_count,
            "stage": norm_stage(r["المرحلة"]) if (r["المجال الموحد"] or "").strip() == "التعليم المدرسي" else "",
            "uniMentioned": (r["جامعي (مذكور)"] or "").strip() == "نعم",
            "reviewStatus": (r["حالة المراجعة"] or "").strip(),
            "source": (r["مصدر التصنيف"] or "").strip(),
            "verify": (r["للتحقق"] or "").strip(),
            "note": (r["ملاحظة"] or "").strip(),
            "yt": (r["رابط YouTube (موحد)"] or "").strip(),
            "ytHandle": handle,
            "ytChannelId": ch_id,
            "rank": int(ix["الترتيب"]),
            "specSize": int(ix["حجم التخصص (عدد القنوات)"]),
            "comp": {
                "rarity": fnum(ix["ندرة التخصص (من 31.25)"]),
                "abundance": fnum(ix["غزارة الإنتاج تقديرية (من 31.25)"]),
                "audience": fnum(ix["حجم الجمهور (من 12.5)"]),
                "cross": fnum(ix["الحضور المتقاطع (من 12.5)"]),
                "extension": fnum(ix["امتداد المحتوى (من 12.5)"]),
            },
            "score": fnum(ix["مؤشر القيمة المعرفية (من 92.67)"]),
            "stale": stale,
        })

    channels.sort(key=lambda c: c["rank"])
    top = channels[0]
    assert top["m"] == 725 and abs(top["score"] - 77.80) < 0.005, \
        f"المتصدر م{top['m']} = {top['score']} ≠ م725 = 77.80 — توقف"
    print(f"المتصدر: م{top['m']} {top['name']} = {top['score']} ✓")
    print(f"رصد قديم: {stale_count} (المتوقع 326)، بلا تاريخ: {no_date_count} (المتوقع 4)")

    # الكنوز — تُنقل كما هي من ملفها
    assert len(treasures) == 15, f"الكنوز {len(treasures)} ≠ 15 — توقف"
    treasures_out = []
    for t in treasures:
        m = int(t["م"])
        ch = next(c for c in channels if c["m"] == m)
        assert abs(ch["score"] - fnum(t["مؤشر القيمة المعرفية (من 92.67)"])) < 0.005, \
            f"درجة كنز م{m} لا تطابق المؤشر"
        treasures_out.append({
            "treasureRank": int(t["ترتيب الكنوز"]),
            "m": m,
            "name": ch["name"],
            "field": ch["field"],
            "specialty": ch["specialty"],
            "specSize": ch["specSize"],
            "followers": ch["followers"],
            "obsDate": ch["obsDate"],
            "score": ch["score"],
            "comp": ch["comp"],
            "reviewStatus": (t["حالة المراجعة"] or "").strip(),
            "note": (t["ملاحظة"] or "").strip(),
        })
    treasures_out.sort(key=lambda t: t["treasureRank"])
    print(f"الكنوز: {len(treasures_out)} ✓")

    # قائمة مراقبة الرادار من سجل الرادار (صفوف نشطة + صف تاريخي)
    watchlist = []
    for row in radar_log:
        m = int(row["م"]) if (row["م"] or "").strip() else None
        if m is None:
            continue
        note = (row["ملاحظة"] or "").strip()
        threatened = ("مهدد" in note) and ("مستبعد" not in note) and ("لم يعد" not in note)
        watchlist.append({
            "m": m,
            "name": (row["اسم القناة"] or "").strip(),
            "yt": (row["رابط يوتيوب"] or "").strip(),
            "specialty": (row["التخصص"] or "").strip(),
            "note": note,
            "history": "محفوظ للتاريخ" in note,
            "threatened": threatened,
        })
    threatened = [w for w in watchlist if w["threatened"]]
    print(f"قائمة المراقبة: {len(watchlist)} صفًا، المهددون: {[w['m'] for w in threatened]}")
    assert sorted(w["m"] for w in threatened) == [16, 376], \
        f"المهددون {sorted(w['m'] for w in threatened)} ≠ [16, 376] — توقف"

    # جدول «بدائل معروفة عبر المجالات» — يُقرأ من جدول الماركداون في ملف الرادار
    alternatives = []
    for line in radar_md.splitlines():
        line = line.strip()
        if not line.startswith("|") or "---" in line or "التخصص الأحادي" in line:
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) != 4:
            continue
        m1 = re.search(r"م(\d+)", cells[1])
        m2 = re.search(r"م(\d+)", cells[3])
        if not m1 or not m2:
            continue
        alternatives.append({
            "specialty": cells[0],
            "channelM": int(m1.group(1)),
            "altSpecialty": cells[2],
            "nearestM": int(m2.group(1)),
        })
    print(f"بدائل معروفة: {len(alternatives)} صفوف")
    assert len(alternatives) == 3, f"بدائل {len(alternatives)} ≠ 3 — توقف"

    # المجالات والتخصصات
    fields = [{"name": f, "count": n}
              for f, n in sorted(Counter(c["field"] for c in channels).items(),
                                 key=lambda kv: -kv[1])]
    specialties = [{"field": f, "name": s, "count": n}
                   for (f, s), n in sorted(
                       Counter((c["field"], c["specialty"]) for c in channels).items(),
                       key=lambda kv: -kv[1])]
    print(f"المجالات: {len(fields)}، التخصصات (مجال×تخصص): {len(specialties)}")

    # رادار الفجوات — التعليم المدرسي فقط (عمود المرحلة معبّأ فيه وحده)
    edu = [c for c in channels if c["field"] == "التعليم المدرسي"]
    stage_counts = Counter(c["stage"] for c in edu)
    edu_specs = sorted({c["specialty"] for c in edu})
    stage_matrix = []
    for s in edu_specs:
        row = {"specialty": s}
        for st in ["ثانوي", "ابتدائي/تأسيس", "عام/غير محدد", "إعدادي/متوسط", "جامعي"]:
            row[st] = sum(1 for c in edu if c["specialty"] == s and c["stage"] == st)
        stage_matrix.append(row)
    empty_cells = [f"{r['specialty']} — {st}"
                   for r in stage_matrix
                   for st in ["إعدادي/متوسط", "ابتدائي/تأسيس", "جامعي"]
                   if r[st] == 0]
    gaps = {
        "educationTotal": len(edu),
        "universityChannels": sum(1 for c in channels if c["stage"] == "جامعي"),
        "universityMentionedEducation": sum(1 for c in edu if c["uniMentioned"]),
        "universityMentionedAll": sum(1 for c in channels if c["uniMentioned"]),
        "stageCounts": {k: stage_counts.get(k, 0) for k in
                        ["ثانوي", "ابتدائي/تأسيس", "عام/غير محدد", "إعدادي/متوسط", "جامعي"]},
        "stageMatrix": stage_matrix,
        "emptyCells": empty_cells,
        "note": "فجوات في الحصر فقط — ليست بالضرورة فجوات في السوق.",
    }
    print(f"التعليم المدرسي: {len(edu)} قناة؛ جامعي: {gaps['universityChannels']}؛ "
          f"«جامعي (مذكور)» في التعليم: {gaps['universityMentionedEducation']}")
    print(f"خلايا مرحلة فارغة في التعليم: {len(empty_cells)}")

    followers = sorted(c["followers"] for c in channels if c["followers"] is not None)
    median_followers = followers[len(followers) // 2]
    data = {
        "meta": {
            "app": "منارة — وكيل اكتشاف المحتوى العربي",
            "source": "منارة_الملف_النظيف_النهائي.csv",
            "reissue": "2026-12-07",
            "indexVersion": "v1.1",
            "indexFile": "مؤشر_القيمة_المعرفية_v1.1_958.csv",
            "treasuresFile": "الكنوز_المخفية_v1.1.csv",
            "generated": str(date.today()),
            "totalRows": 1000,
            "totalPrimary": len(channels),
            "duplicatesFlagged": 42,
            "fieldsCount": len(fields),
            "staleCount": stale_count,
            "noDateCount": no_date_count,
            "forVerification": sum(1 for c in channels if c["verify"]),
            "unreviewed": sum(1 for c in channels if c["reviewStatus"] == "مقترح لم يراجع"),
            "indexMax": 92.67,
            "medianFollowers": median_followers,
            "weights": {
                "rarity": 31.25,
                "abundance": 31.25,
                "audience": 12.5,
                "cross": 12.5,
                "extension": 12.5,
            },
            "weightsNote": "من تقرير الجودة القسم 12 — حداثة النشاط والتنوع الموضوعي وحداثة الرصد = 0 (تحتاج طبقة حية). المؤشر v1.1 مقترح، لم يُختبر صدقه.",
        },
        "fields": fields,
        "specialties": specialties,
        "channels": channels,
        "treasures": treasures_out,
        "watchlist": watchlist,
        "alternatives": alternatives,
        "gaps": gaps,
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"كُتب: {out} ({out.stat().st_size/1024:.0f} KB)")
    print("تم ✓")


if __name__ == "__main__":
    sys.exit(main())
