/**
 * CAKAP LOS RSMH — Google Apps Script 2-Way Sync Bridge (100% Gratis)
 *
 * Cara Pasang:
 * 1. Buka Google Spreadsheet Anda -> klik menu: Ekstensi (Extensions) -> Apps Script
 * 2. Hapus kode default, tempel seluruh kode ini, lalu Simpan (Ctrl+S).
 * 3. Klik "Deploy" (Terapkan) -> "New deployment" (Deployment baru).
 * 4. Pilih Type: "Web app".
 *    - Execute as: Me (email Anda)
 *    - Who has access: Anyone (agar aplikasi web bisa membaca & menulis tanpa login ulang)
 * 5. Klik Deploy -> Authorize access -> salin URL Web App (berakhiran /exec).
 * 6. Tempel URL tersebut di menu "Pengaturan Sync" pada Aplikasi Web CAKAP LOS.
 */

const SHEET_DISPLAY = "1. Nurse Station Display";
const SHEET_MASTER = "2. Master SL, DPJP & Perawat PJ";
const SHEET_TTV = "5. Pemantau TTV per Kamar";
const SHEET_BEDAH = "7. Rekap Bedah & Post Op ASA";

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatDateCell(rawVal, displayVal) {
  if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
    return Utilities.formatDate(rawVal, "Asia/Jakarta", "dd-MM-yyyy");
  }
  return displayVal || "";
}

function parseDateValue(str) {
  const s = String(str || "").trim();
  if (!s) return "";
  let m = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return s;
}

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const wsDisplay = ss.getSheetByName(SHEET_DISPLAY);
    const wsMaster = ss.getSheetByName(SHEET_MASTER);
    const wsTtv = ss.getSheetByName(SHEET_TTV);

    // 1. Read 40 beds (each bed = 3 rows, starting row 7 -> rows 7..126)
    const displayRange = wsDisplay.getRange("A7:U126");
    const displayVals = displayRange.getDisplayValues();
    const rawVals = displayRange.getValues();
    const patients = [];
    for (let i = 0; i < 40; i++) {
      const r0 = displayVals[i * 3] || [];
      const r1 = displayVals[i * 3 + 1] || [];
      const r2 = displayVals[i * 3 + 2] || [];
      const raw0 = rawVals[i * 3] || [];
      patients.push({
        slotIndex: i,
        baseRow: 7 + i * 3,
        bed: r0[0] || "",
        nama: r0[1] || "",
        noRm: r0[2] || "",
        noReg: r1[2] || "",
        diagnosis: r0[3] || "",
        kategoriSl: r0[4] || "",
        dpjp1: r0[5] || "",
        dpjp2: r1[5] || "",
        dpjp3: r2[5] || "",
        perawatPj: r0[6] || "",
        tglMasuk: formatDateCell(raw0[7], r0[7]),
        hariRawat: Number(r0[8]) || 0,
        targetSl: Number(r0[9]) || 0,
        statusLos: r0[10] || "",
        statusIngatkan: r0[11] || "",
        rencana: r0[16] || "",
        statusBedah: r0[17] || "Non-Operasi",
        tglOperasi: formatDateCell(raw0[18], r0[18]),
        statusAsa: r0[19] || "Non-ASA",
        statusLosAsa: r0[20] || ""
      });
    }

    // 2. Read Master Sheet
    const tplDpjp = wsMaster.getRange("A4").getDisplayValue();
    const tplPerawat = wsMaster.getRange("A6").getDisplayValue();
    const tplDpjpBedah = wsMaster.getRange("F4").getDisplayValue();
    const tplPerawatBedah = wsMaster.getRange("F6").getDisplayValue();
    const masterVals = wsMaster.getRange("A10:J510").getDisplayValues();

    const diagnoses = [];
    const slCategories = [];
    const dpjps = [];
    const nurses = [];

    masterVals.forEach((row, idx) => {
      const rowNum = 10 + idx;
      if (row[0]) diagnoses.push({ rowNum, name: row[0].trim(), sl: Number(row[1]) || 5, ksm: (row[2] || "").trim() });
      if (row[4]) slCategories.push(row[4].trim());
      if (row[5]) dpjps.push({ rowNum, name: row[5].trim(), wa: (row[6] || "").replace(/[^0-9]/g, "") });
      if (row[8]) nurses.push({ rowNum, name: row[8].trim(), wa: (row[9] || "").replace(/[^0-9]/g, "") });
    });

    // 3. Read TTV Sheet (rows 8..47)
    let ttvRows = [];
    if (wsTtv) {
      const ttvVals = wsTtv.getRange("A8:U47").getDisplayValues();
      ttvRows = ttvVals
        .map((r, idx) => ({
          rowNum: 8 + idx,
          no: r[0],
          bed: r[1],
          nama: r[2],
          pagi: { td: r[3], hr: r[4], rr: r[5], suhu: r[6], spo2: r[7], bss: r[8] },
          siang: { td: r[9], hr: r[10], rr: r[11], suhu: r[12], spo2: r[13], bss: r[14] },
          malam: { td: r[15], hr: r[16], rr: r[17], suhu: r[18], spo2: r[19], bss: r[20] }
        }))
        .filter(item => item.bed || item.nama);
    }

    // 4. Read Tab 7 Pre-Op Pra Koding statuses (rows 14..53)
    const wsBedah = ss.getSheetByName(SHEET_BEDAH);
    let praKoding = [];
    if (wsBedah) {
      const pkVals = wsBedah.getRange("B14:J53").getDisplayValues();
      praKoding = pkVals
        .map((r, idx) => ({
          rowNum: 14 + idx,
          bed: r[0] || "",
          nama: r[1] || "",
          statusPraKoding: r[7] || "Belum Pra Koding",
          keterangan: r[8] || ""
        }))
        .filter(item => item.bed || item.nama);
    }

    return jsonResponse({
      ok: true,
      syncedAt: new Date().toISOString(),
      title: ss.getName(),
      templates: { dpjp: tplDpjp, perawat: tplPerawat, dpjpBedah: tplDpjpBedah, perawatBedah: tplPerawatBedah },
      patients: patients,
      master: { diagnoses: diagnoses, slCategories: slCategories, dpjps: dpjps, nurses: nurses },
      ttv: ttvRows,
      praKoding: praKoding
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const wsDisplay = ss.getSheetByName(SHEET_DISPLAY);

    if (body.action === "updatePatient") {
      const p = body.patient;
      const r = Number(p.baseRow);
      if (!r || r < 7 || r > 124) throw new Error("Invalid baseRow");

      // Only write input cells; preserve formula cells (I, K, M, N, O, P)
      wsDisplay.getRange(r, 1).setValue(p.bed || "");
      wsDisplay.getRange(r, 2).setValue(p.nama || "");
      wsDisplay.getRange(r, 3).setValue(p.noRm || "");
      wsDisplay.getRange(r + 1, 3).setValue(p.noReg || "");
      wsDisplay.getRange(r, 4).setValue(p.diagnosis || "");
      wsDisplay.getRange(r, 5).setValue(p.kategoriSl || "");
      wsDisplay.getRange(r, 6).setValue(p.dpjp1 || "");
      wsDisplay.getRange(r + 1, 6).setValue(p.dpjp2 || "");
      wsDisplay.getRange(r + 2, 6).setValue(p.dpjp3 || "");
      wsDisplay.getRange(r, 7).setValue(p.perawatPj || "");
      if (p.tglMasuk) {
        const dtMasuk = parseDateValue(p.tglMasuk);
        const cMasuk = wsDisplay.getRange(r, 8);
        cMasuk.setValue(dtMasuk);
        if (dtMasuk instanceof Date) cMasuk.setNumberFormat("dd-MM-yyyy");
      }
      if (p.targetSl !== undefined && p.targetSl !== "") {
        wsDisplay.getRange(r, 10).setValue(Number(p.targetSl));
      }
      wsDisplay.getRange(r, 12).setValue(p.statusIngatkan || "Belum Perlu");
      wsDisplay.getRange(r, 17).setValue(p.rencana || "");
      wsDisplay.getRange(r, 18).setValue(p.statusBedah || "Non-Operasi");
      if (p.tglOperasi) {
        const dtOp = parseDateValue(p.tglOperasi);
        const cOp = wsDisplay.getRange(r, 19);
        cOp.setValue(dtOp);
        if (dtOp instanceof Date) cOp.setNumberFormat("dd/MM/yyyy");
      } else {
        wsDisplay.getRange(r, 19).setValue("");
      }
      wsDisplay.getRange(r, 20).setValue(p.statusAsa || "Non-ASA");

      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Pasien berhasil disimpan ke Google Sheets" });
    }

    if (body.action === "clearPatient") {
      const r = Number(body.baseRow);
      if (!r || r < 7 || r > 124) throw new Error("Invalid baseRow");
      wsDisplay.getRange(r, 2, 1, 6).clearContent();
      wsDisplay.getRange(r + 1, 3).clearContent();
      wsDisplay.getRange(r + 1, 6, 2, 1).clearContent();
      wsDisplay.getRange(r, 8).clearContent();
      wsDisplay.getRange(r, 12).setValue("Belum Perlu");
      wsDisplay.getRange(r, 17).clearContent();
      wsDisplay.getRange(r, 18).setValue("Non-Operasi");
      wsDisplay.getRange(r, 19).clearContent();
      wsDisplay.getRange(r, 20).setValue("Non-ASA");
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Bed berhasil dikosongkan" });
    }

    if (body.action === "updateStatus") {
      const r = Number(body.baseRow);
      if (body.statusIngatkan !== undefined) wsDisplay.getRange(r, 12).setValue(body.statusIngatkan);
      if (body.rencana !== undefined) wsDisplay.getRange(r, 17).setValue(body.rencana);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Status diperbarui" });
    }

    if (body.action === "updateTtv") {
      const wsTtv = ss.getSheetByName(SHEET_TTV);
      if (!wsTtv) throw new Error("Sheet TTV tidak ditemukan");
      const r = Number(body.rowNum);
      const shift = body.shift; // "pagi" | "siang" | "malam"
      const colStart = shift === "pagi" ? 4 : shift === "siang" ? 10 : 16;
      const d = body.data || {};
      wsTtv.getRange(r, colStart, 1, 6).setValues([[
        d.td || "", d.hr || "", d.rr || "", d.suhu || "", d.spo2 || "", d.bss || ""
      ]]);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "TTV tersimpan ke Google Sheets" });
    }

    if (body.action === "addMasterDiagnosis") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const colA = wsMaster.getRange("A10:A510").getValues();
      const emptyIdx = colA.findIndex(r => !String(r[0]).trim());
      if (emptyIdx === -1) throw new Error("Slot Master Diagnosis penuh (maks 500)");
      const targetRow = 10 + emptyIdx;
      wsMaster.getRange(targetRow, 1, 1, 3).setValues([[
        body.name || "", Number(body.sl) || 5, body.ksm || ""
      ]]);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Diagnosis ditambahkan ke Master Sheets" });
    }

    if (body.action === "addMasterStaff") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const isDpjp = body.role === "DPJP";
      const colStart = isDpjp ? 6 : 9; // Col F (6) for DPJP, Col I (9) for Perawat PJ
      const colRange = isDpjp ? "F10:F510" : "I10:I510";
      const vals = wsMaster.getRange(colRange).getValues();
      const emptyIdx = vals.findIndex(r => !String(r[0]).trim());
      if (emptyIdx === -1) throw new Error("Slot Master penuh (maks 500)");
      const targetRow = 10 + emptyIdx;
      const cleanWa = String(body.wa || "").replace(/[^0-9]/g, "");
      wsMaster.getRange(targetRow, colStart, 1, 2).setValues([[body.name || "", cleanWa]]);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, rowNum: targetRow, message: `${body.role} ditambahkan ke Master Sheets` });
    }

    if (body.action === "updateMasterDiagnosis") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const r = Number(body.rowNum);
      if (!r || r < 10 || r > 510) throw new Error("Baris Master tidak valid");
      wsMaster.getRange(r, 1, 1, 3).setValues([[body.name || "", Number(body.sl) || 5, body.ksm || ""]]);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Diagnosis Master diperbarui" });
    }

    if (body.action === "deleteMasterDiagnosis") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const r = Number(body.rowNum);
      if (!r || r < 10 || r > 510) throw new Error("Baris Master tidak valid");
      wsMaster.getRange(r, 1, 1, 3).clearContent();
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Diagnosis dihapus dari Master" });
    }

    if (body.action === "updateMasterStaff") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const r = Number(body.rowNum);
      if (!r || r < 10 || r > 510) throw new Error("Baris Master tidak valid");
      const colStart = body.role === "DPJP" ? 6 : 9;
      const cleanWa = String(body.wa || "").replace(/[^0-9]/g, "");
      wsMaster.getRange(r, colStart, 1, 2).setValues([[body.name || "", cleanWa]]);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: `${body.role} diperbarui` });
    }

    if (body.action === "deleteMasterStaff") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      const r = Number(body.rowNum);
      if (!r || r < 10 || r > 510) throw new Error("Baris Master tidak valid");
      const colStart = body.role === "DPJP" ? 6 : 9;
      wsMaster.getRange(r, colStart, 1, 2).clearContent();
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: `${body.role} dihapus dari Master` });
    }

    if (body.action === "updateTemplates") {
      const wsMaster = ss.getSheetByName(SHEET_MASTER);
      if (body.dpjp !== undefined) wsMaster.getRange("A4").setValue(body.dpjp);
      if (body.perawat !== undefined) wsMaster.getRange("A6").setValue(body.perawat);
      if (body.dpjpBedah !== undefined) wsMaster.getRange("F4").setValue(body.dpjpBedah);
      if (body.perawatBedah !== undefined) wsMaster.getRange("F6").setValue(body.perawatBedah);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, message: "Template WhatsApp tersimpan ke Google Sheets" });
    }

    if (body.action === "updatePraKoding") {
      const wsBedah = ss.getSheetByName(SHEET_BEDAH);
      if (!wsBedah) throw new Error("Sheet 7 tidak ditemukan");
      let r = Number(body.rowNum);
      if (body.bed) {
        const beds = wsBedah.getRange("B14:B53").getDisplayValues();
        const foundIdx = beds.findIndex(x => String(x[0]).trim() === String(body.bed).trim());
        if (foundIdx >= 0) r = 14 + foundIdx;
      }
      if (!r || r < 14 || r > 53) throw new Error("Baris Pra Koding tidak valid");
      if (body.statusPraKoding !== undefined) wsBedah.getRange(r, 9).setValue(body.statusPraKoding);
      if (body.keterangan !== undefined) wsBedah.getRange(r, 10).setValue(body.keterangan);
      SpreadsheetApp.flush();
      return jsonResponse({ ok: true, rowNum: r, message: "Status Pra Koding tersimpan ke Google Sheets" });
    }

    return jsonResponse({ ok: false, error: "Action tidak dikenal" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}
